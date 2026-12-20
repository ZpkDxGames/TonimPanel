package instances

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"errors"
	"golang.org/x/sys/unix"
	"io"
	"math/big"
	"net"
	"os"
	"regexp"
	"software.sslmate.com/src/go-pkcs12"
	"strconv"
	"syscall"
	"time"
)

var release = regexp.MustCompile(`^([1-9][0-9]?)\.(0|[1-9][0-9]{0,2})(?:\.(0|[1-9][0-9]{0,2}))?$`)

func supportsManagement(version string) bool {
	parts := release.FindStringSubmatch(version)
	if parts == nil {
		return false
	}
	major, _ := strconv.Atoi(parts[1])
	minor, _ := strconv.Atoi(parts[2])
	patch, _ := strconv.Atoi(parts[3])
	return major >= 26 || major == 1 && (minor > 21 || minor == 21 && patch >= 9)
}

const keyFile = "management.p12"

func password(secret string) string {
	sum := sha256.Sum256([]byte("keystore:" + secret))
	return hex.EncodeToString(sum[:])
}
func (m *Manager) provision(dir *os.File, c *Config) error {
	if c.Software == "velocity" || !supportsManagement(c.Version) {
		return nil
	}
	for attempt := 0; attempt < 32; attempt++ {
		l, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return err
		}
		port := l.Addr().(*net.TCPAddr).Port
		l.Close()
		busy := port == c.Port
		for _, en := range m.items {
			busy = busy || en.config.Port == port || en.config.managementPort == port
		}
		if !busy {
			c.managementPort = port
			break
		}
	}
	if c.managementPort == 0 {
		return errors.New("no local management port")
	}
	var secret [20]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return err
	}
	c.secret = hex.EncodeToString(secret[:])
	return writeStore(dir, c, keyFile)
}
func writeStore(dir *os.File, c *Config, name string) error {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return err
	}
	cert := &x509.Certificate{Subject: pkix.Name{CommonName: "tonimpanel-" + c.ID}, SerialNumber: serial, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(5, 0, 0), IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	c.cert, err = x509.CreateCertificate(rand.Reader, cert, cert, &key.PublicKey, key)
	if err != nil {
		return err
	}
	leaf, err := x509.ParseCertificate(c.cert)
	if err != nil {
		return err
	}
	data, err := pkcs12.Modern.Encode(key, leaf, nil, password(c.secret))
	if err != nil {
		return err
	}
	fd, err := unix.Openat(int(dir.Fd()), name, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(fd), keyFile)
	_, err = f.Write(data)
	c.enabled = true
	return errors.Join(err, f.Sync(), f.Close())
}
func checkStore(dir *os.File) error {
	f, err := openNoLinks(int(dir.Fd()), keyFile, unix.O_RDONLY|unix.O_NONBLOCK)
	if err != nil {
		return err
	}
	defer f.Close()
	i, err := f.Stat()
	if err != nil || !i.Mode().IsRegular() || i.Mode().Perm()&0077 != 0 || i.Sys().(*syscall.Stat_t).Nlink != 1 {
		return errors.New("invalid private management keystore")
	}
	return nil
}

// Caller holds the supervisor lock after verifying properties, before spawning.
func (m *Manager) repair(en *entry, dir *os.File) error {
	c := en.config
	if !c.enabled {
		return nil
	}
	old, e := x509.ParseCertificate(c.cert)
	if e != nil {
		return e
	}
	if old.Subject.String() != "" && old.Issuer.String() != "" {
		return nil
	}
	if en.child != nil {
		return ErrState
	}
	fd := int(dir.Fd())
	f, e := openNoLinks(fd, keyFile, unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return e
	}
	b, e := io.ReadAll(io.LimitReader(f, 1<<20))
	f.Close()
	if e != nil {
		return e
	}
	_, leaf, e := pkcs12.Decode(b, password(c.secret))
	if e != nil {
		return errors.New("invalid private store")
	}
	previous := c.cert
	swapped := false
	const stage = ".management-repair.p12"
	exchange := func() error { return unix.Renameat2(fd, stage, fd, keyFile, unix.RENAME_EXCHANGE) }
	if leaf.Subject.String() == "" || leaf.Issuer.String() == "" {
		if !bytes.Equal(previous, leaf.Raw) {
			return errors.New("unexpected legacy certificate")
		}
		// Remove an interrupted staging file only inside this pinned private directory.
		if e = unix.Unlinkat(fd, stage, 0); e != nil && e != unix.ENOENT {
			return e
		}
		defer unix.Unlinkat(fd, stage, 0)
		if e = writeStore(dir, &c, stage); e != nil {
			return e
		}
		if e = exchange(); e != nil {
			return e
		}
		swapped = true
	} else {
		// Interrupted after durable exchange, before SQLite commit. Preserve valid store.
		if leaf.Subject.CommonName != "tonimpanel-"+c.ID || leaf.Issuer.CommonName != leaf.Subject.CommonName || leaf.VerifyHostname("127.0.0.1") != nil || leaf.CheckSignature(leaf.SignatureAlgorithm, leaf.RawTBSCertificate, leaf.Signature) != nil {
			return errors.New("unexpected replacement certificate")
		}
		c.cert = leaf.Raw
	}
	if e = dir.Sync(); e == nil {
		r, err := m.db.Exec("UPDATE instances SET mgmt_cert=? WHERE id=? AND mgmt_enabled=1 AND mgmt_cert=?", c.cert, c.ID, previous)
		e = err
		if e == nil {
			if n, _ := r.RowsAffected(); n != 1 {
				e = ErrState
			}
		}
	}
	if e != nil {
		if swapped {
			return errors.Join(e, exchange(), dir.Sync())
		}
		return e
	}
	en.config.cert = c.cert
	if !swapped {
		unix.Unlinkat(fd, stage, 0)
	}
	return nil
}
