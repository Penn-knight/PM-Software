package store

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const (
	passwordHashAlgorithm  = "pbkdf2_sha256"
	passwordHashIterations = 120000
	passwordSaltBytes      = 16
	passwordKeyBytes       = 32

	seedAdminPasswordHash = "pbkdf2_sha256$120000$YWRtaW4tc2VlZC0yMDI2IQ$LI1DwlU8cB0e0C9uMozNt7vnJ6DbKDSBL7+1ZseFXes"
	seedAlicePasswordHash = "pbkdf2_sha256$120000$YWxpY2Utc2VlZC0yMDI2IQ$/U7Z/ic7cOuk+X20i3iKXXrJgSas9HoquKND/jfAZVw"
	seedBobPasswordHash   = "pbkdf2_sha256$120000$Ym9iLXNlZWQtMjAyNiEhIQ$WlT0Myai3+r7bVHas5jXvb/ElfrIK1E+W52/y2668Ac"
)

var (
	ErrOldPasswordIncorrect = errors.New("旧密码不正确")
	ErrPasswordUnchanged    = errors.New("新密码不能与旧密码一样")
	ErrNewPasswordEmpty     = errors.New("请输入新密码")
)

func changedPasswordHash(stored, oldPassword, newPassword string) (string, error) {
	if !verifyPassword(stored, oldPassword) {
		return "", ErrOldPasswordIncorrect
	}
	newPassword = strings.TrimSpace(newPassword)
	if newPassword == "" {
		return "", ErrNewPasswordEmpty
	}
	if newPassword == strings.TrimSpace(oldPassword) {
		return "", ErrPasswordUnchanged
	}
	return hashPassword(newPassword)
}

func (store *MemoryStore) ChangePassword(userID int64, oldPassword, newPassword string) error {
	store.mu.RLock()
	previous, ok := store.users[userID]
	store.mu.RUnlock()
	if !ok || previous.User.Status != "active" {
		return ErrOldPasswordIncorrect
	}
	nextHash, err := changedPasswordHash(previous.PasswordHash, oldPassword, newPassword)
	if err != nil {
		return err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	current, ok := store.users[userID]
	if !ok || current.User.Status != "active" || current.PasswordHash != previous.PasswordHash {
		return ErrOldPasswordIncorrect
	}
	current.PasswordHash = nextHash
	store.users[userID] = current
	return nil
}

func (store *MySQLCLIStore) ChangePassword(userID int64, oldPassword, newPassword string) error {
	return changeMySQLPassword(userID, oldPassword, newPassword, store.queryRows)
}

func changeMySQLPassword(userID int64, oldPassword, newPassword string, query func(string) ([]map[string]string, error)) error {
	rows, err := query(fmt.Sprintf("SELECT password_hash FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL LIMIT 1", userID))
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return ErrOldPasswordIncorrect
	}
	previous := rows[0]["password_hash"]
	nextHash, err := changedPasswordHash(previous, oldPassword, newPassword)
	if err != nil {
		return err
	}
	// Compare the verified value atomically, including when upgrading a legacy plaintext credential.
	rows, err = query(fmt.Sprintf("UPDATE users SET password_hash = %s WHERE id = %d AND status = 'active' AND deleted_at IS NULL AND SHA2(password_hash, 256) = '%x'; SELECT ROW_COUNT() AS affected", sqlString(nextHash), userID, sha256.Sum256([]byte(previous))))
	if err != nil {
		return err
	}
	if len(rows) != 1 || rows[0]["affected"] != "1" {
		return ErrOldPasswordIncorrect
	}
	return nil
}

func hashPassword(password string) (string, error) {
	password = strings.TrimSpace(password)
	if password == "" {
		return "", errors.New("password is required")
	}
	salt := make([]byte, passwordSaltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := pbkdf2SHA256([]byte(password), salt, passwordHashIterations, passwordKeyBytes)
	return fmt.Sprintf(
		"%s$%d$%s$%s",
		passwordHashAlgorithm,
		passwordHashIterations,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key),
	), nil
}

func verifyPassword(stored string, password string) bool {
	stored = strings.TrimSpace(stored)
	password = strings.TrimSpace(password)
	if stored == "" || password == "" {
		return false
	}
	if !strings.HasPrefix(stored, passwordHashAlgorithm+"$") {
		return subtle.ConstantTimeCompare([]byte(stored), []byte(password)) == 1
	}
	parts := strings.Split(stored, "$")
	if len(parts) != 4 || parts[0] != passwordHashAlgorithm {
		return false
	}
	iterations, err := strconv.Atoi(parts[1])
	if err != nil || iterations <= 0 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[2])
	if err != nil {
		return false
	}
	expected, err := base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil || len(expected) == 0 {
		return false
	}
	actual := pbkdf2SHA256([]byte(password), salt, iterations, len(expected))
	return subtle.ConstantTimeCompare(actual, expected) == 1
}

func seedPasswordHash(password string) string {
	switch password {
	case "admin123":
		return seedAdminPasswordHash
	case "alice123":
		return seedAlicePasswordHash
	case "bob123":
		return seedBobPasswordHash
	default:
		hash, err := hashPassword(password)
		if err != nil {
			panic(err)
		}
		return hash
	}
}

func pbkdf2SHA256(password []byte, salt []byte, iterations int, keyLength int) []byte {
	hashLength := sha256.Size
	blocks := (keyLength + hashLength - 1) / hashLength
	derived := make([]byte, 0, blocks*hashLength)
	for block := 1; block <= blocks; block++ {
		mac := hmac.New(sha256.New, password)
		mac.Write(salt)
		mac.Write([]byte{byte(block >> 24), byte(block >> 16), byte(block >> 8), byte(block)})
		sum := mac.Sum(nil)
		blockKey := append([]byte(nil), sum...)
		for iteration := 1; iteration < iterations; iteration++ {
			mac.Reset()
			mac.Write(sum)
			sum = mac.Sum(nil)
			for index := range blockKey {
				blockKey[index] ^= sum[index]
			}
		}
		derived = append(derived, blockKey...)
	}
	return derived[:keyLength]
}
