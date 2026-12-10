package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type Claims struct {
	UserID         int64  `json:"user_id"`
	Username       string `json:"username"`
	CompanyRole    string `json:"company_role"`
	ExpiresAt      int64  `json:"expires_at"`
	SessionID      string `json:"session_id,omitempty"`
	AbsoluteExpiry int64  `json:"absolute_expiry,omitempty"` // Only present on sessions issued under the previous policy.
}

type TokenService struct {
	secret []byte
}

const (
	sessionLifetime       = 24 * time.Hour
	renewalWindow         = 30 * time.Minute
	legacySessionLifetime = 8 * time.Hour
)

func (claims Claims) WithActivity(now time.Time) Claims {
	remaining := claims.ExpiresAt - now.Unix()
	if remaining <= 0 {
		return claims
	}
	if claims.AbsoluteExpiry != 0 {
		// The old ceiling was fixed at login + 8h, so the original login time is known.
		claims.ExpiresAt = claims.AbsoluteExpiry + int64((sessionLifetime-legacySessionLifetime)/time.Second)
		claims.AbsoluteExpiry = 0
	} else if remaining <= int64(renewalWindow/time.Second) {
		claims.ExpiresAt += int64(renewalWindow / time.Second)
	}
	return claims
}

func NewTokenService(secret string) *TokenService {
	if secret == "" {
		secret = "local-development-secret"
	}
	return &TokenService{secret: []byte(secret)}
}

func (service *TokenService) Sign(claims Claims) (string, error) {
	if claims.ExpiresAt == 0 {
		claims.ExpiresAt = time.Now().Add(sessionLifetime).Unix()
		claims.SessionID = rand.Text()
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encodedPayload := base64.RawURLEncoding.EncodeToString(payload)
	signature := service.sign(encodedPayload)
	return encodedPayload + "." + signature, nil
}

func (service *TokenService) Verify(token string) (Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return Claims{}, errors.New("invalid token format")
	}
	expected := service.sign(parts[0])
	if !hmac.Equal([]byte(expected), []byte(parts[1])) {
		return Claims{}, errors.New("invalid token signature")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Claims{}, errors.New("invalid token payload")
	}
	var claims Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		return Claims{}, errors.New("invalid token claims")
	}
	if claims.UserID == 0 || claims.Username == "" {
		return Claims{}, errors.New("invalid token identity")
	}
	if claims.ExpiresAt == 0 {
		return Claims{}, errors.New("missing token expiry")
	}
	if claims.ExpiresAt <= time.Now().Unix() {
		return Claims{}, errors.New("token expired")
	}
	return claims, nil
}

func (service *TokenService) sign(payload string) string {
	mac := hmac.New(sha256.New, service.secret)
	mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// Invitation signatures use a separate purpose so links cannot authenticate API calls.
func (service *TokenService) SignInvitation(claims Claims) (string, error) {
	claims.ExpiresAt = time.Now().Add(7 * 24 * time.Hour).Unix()
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	return encoded + "." + service.sign("invitation:"+encoded), nil
}
func (service *TokenService) VerifyInvitation(token string) (Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 || !hmac.Equal([]byte(service.sign("invitation:"+parts[0])), []byte(parts[1])) {
		return Claims{}, errors.New("invalid invitation")
	}
	return service.Verify(parts[0] + "." + service.sign(parts[0]))
}
