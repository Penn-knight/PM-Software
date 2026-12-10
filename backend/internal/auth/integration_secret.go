package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
)

// SealIntegrationSecret binds the encrypted value to its project and setting.
func (s *TokenService) SealIntegrationSecret(binding, value string) (string, error) {
	gcm, err := s.integrationCipher()
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(gcm.Seal(nil, nil, []byte(value), []byte(binding))), nil
}

func (s *TokenService) OpenIntegrationSecret(binding, value string) (string, error) {
	data, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return "", err
	}
	gcm, err := s.integrationCipher()
	if err != nil {
		return "", err
	}
	plain, err := gcm.Open(nil, nil, data, []byte(binding))
	return string(plain), err
}

func (s *TokenService) integrationCipher() (cipher.AEAD, error) {
	key := hmac.New(sha256.New, s.secret)
	key.Write([]byte("project-api-settings/encryption/v1"))
	block, err := aes.NewCipher(key.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
