package app

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"runtime"
)

func ensureAccessPassword(path string) error {
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		return err
	}
	var secret [24]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(hex.EncodeToString(secret[:]) + "\n")
	closeErr := f.Close()
	if err = errors.Join(err, closeErr); err != nil {
		_ = os.Remove(path)
	}
	return err
}

func loadAccessVerifier(path string) (func(string) bool, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("访问密码文件必须是普通文件，Linux/macOS 权限须为 0600 或 0400")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 1027))
	if err != nil {
		return nil, err
	}
	defer clear(raw)
	value := bytes.TrimSuffix(bytes.TrimSuffix(raw, []byte("\n")), []byte("\r"))
	if len(value) < 16 || len(value) > 1024 || bytes.ContainsAny(value, "\x00\r\n") {
		return nil, errors.New("访问密码文件须包含独立的一行密码（16 至 1024 字节）")
	}
	// The verifier and its random key exist only for this service instance.
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return nil, err
	}
	digest := func(value []byte) []byte {
		mac := hmac.New(sha256.New, key[:])
		_, _ = mac.Write(value)
		return mac.Sum(nil)
	}
	expected := digest(value)
	return func(candidate string) bool {
		return len(candidate) <= 1024 && hmac.Equal(digest([]byte(candidate)), expected)
	}, nil
}
