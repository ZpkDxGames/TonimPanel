package instances

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"golang.org/x/sys/unix"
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
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return err
	}
	cert := &x509.Certificate{SerialNumber: serial, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(5, 0, 0), IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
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
	fd, err := unix.Openat(int(dir.Fd()), keyFile, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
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
