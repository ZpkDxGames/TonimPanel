package instances

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"os"
	"os/exec"
	"path/filepath"
	"software.sslmate.com/src/go-pkcs12"
	"testing"
)

func TestRepair(t *testing.T) {
	m, c := testManager(t)
	c.Version = "1.21.11"
	if e := m.Create(c); e != nil {
		t.Fatal(e)
	}
	en := m.items[c.ID]
	c = en.config
	dir, e := m.layout.directory(c)
	if e != nil {
		t.Fatal(e)
	}
	defer dir.Close()
	check := func() *x509.Certificate {
		a, e := x509.ParseCertificate(en.config.cert)
		if e != nil || a.Subject.CommonName != "tonimpanel-"+c.ID || a.Issuer.CommonName != a.Subject.CommonName || a.VerifyHostname("127.0.0.1") != nil || a.KeyUsage&x509.KeyUsageDigitalSignature == 0 || a.ExtKeyUsage[0] != x509.ExtKeyUsageServerAuth {
			t.Fatal("certificate")
		}
		return a
	}
	a := check()
	a.Subject.CommonName = ""
	a.RawSubject = nil
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	a.PublicKey = &key.PublicKey
	legacy, e := x509.CreateCertificate(rand.Reader, a, a, &key.PublicKey, key)
	if e != nil {
		t.Fatal(e)
	}
	a, _ = x509.ParseCertificate(legacy)
	b, e := pkcs12.Modern.Encode(key, a, nil, password(c.secret))
	if e != nil {
		t.Fatal(e)
	}
	path := filepath.Join(c.Directory, keyFile)
	if e = os.WriteFile(path, b, 0600); e != nil {
		t.Fatal(e)
	}
	en.config.cert = legacy
	if _, e = m.db.Exec("UPDATE instances SET mgmt_cert=? WHERE id=?", legacy, c.ID); e != nil {
		t.Fatal(e)
	}
	if e = m.repair(en, dir); e != nil {
		t.Fatal(e)
	}
	check()
	var saved []byte
	if e = m.db.QueryRow("SELECT mgmt_cert FROM instances WHERE id=?", c.ID).Scan(&saved); e != nil || !bytes.Equal(saved, en.config.cert) {
		t.Fatal("pin")
	}
	st, _ := os.Stat(path)
	if st.Mode().Perm() != 0600 || m.repair(en, dir) != nil {
		t.Fatal("mode")
	}
	after, _ := os.Stat(path)
	if !os.SameFile(st, after) {
		t.Fatal("rewrote valid store")
	}
	if _, e = exec.LookPath("keytool"); e == nil {
		cmd := exec.Command("keytool", "-list", "-keystore", path, "-storetype", "PKCS12", "-storepass:env", "TEST_PASS")
		cmd.Env = append(os.Environ(), "TEST_PASS="+password(c.secret))
		if e = cmd.Run(); e != nil {
			t.Fatal(e)
		}
		t.Log("keytool passed")
	}
}
