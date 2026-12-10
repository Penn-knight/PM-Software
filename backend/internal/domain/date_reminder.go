package domain

import (
	"errors"
	"strings"
	"time"
)

const (
	DateReminderDeliveryPending   = "pending"
	DateReminderDeliveryClaimed   = "claimed"
	DateReminderDeliveryDisplayed = "displayed"
)

var (
	ErrInvalidDateReminderTransition = errors.New("invalid date reminder delivery transition")
	ErrDateReminderClaimToken        = errors.New("invalid date reminder claim token")
)

// ClaimDateReminderDelivery moves a due pending delivery into the claimed
// state. A claimed delivery may be reclaimed only when its lease has expired.
func ClaimDateReminderDelivery(delivery DateReminderDelivery, claimToken string, now time.Time, claimTTL time.Duration) (DateReminderDelivery, error) {
	claimToken = strings.TrimSpace(claimToken)
	if claimToken == "" {
		return DateReminderDelivery{}, ErrDateReminderClaimToken
	}
	if claimTTL <= 0 || now.IsZero() || delivery.DueAt.IsZero() || delivery.DueAt.After(now) {
		return DateReminderDelivery{}, ErrInvalidDateReminderTransition
	}

	switch delivery.Status {
	case DateReminderDeliveryPending:
	case DateReminderDeliveryClaimed:
		if delivery.ClaimedAt == nil || now.Before(delivery.ClaimedAt.Add(claimTTL)) {
			return DateReminderDelivery{}, ErrInvalidDateReminderTransition
		}
	default:
		return DateReminderDelivery{}, ErrInvalidDateReminderTransition
	}

	delivery.Status = DateReminderDeliveryClaimed
	delivery.ClaimToken = claimToken
	delivery.ClaimedAt = timePointer(now)
	delivery.ClaimExpiresAt = timePointer(now.Add(claimTTL))
	delivery.DisplayedAt = nil
	delivery.CleanupAt = nil
	delivery.UpdatedAt = now
	return delivery, nil
}

// DisplayDateReminderDelivery acknowledges a currently claimed delivery. The
// claim token binds the acknowledgement to the active lease.
func DisplayDateReminderDelivery(delivery DateReminderDelivery, claimToken string, now time.Time, cleanupAfter time.Duration) (DateReminderDelivery, error) {
	if delivery.Status != DateReminderDeliveryClaimed || delivery.ClaimedAt == nil || cleanupAfter <= 0 || now.IsZero() || now.Before(*delivery.ClaimedAt) {
		return DateReminderDelivery{}, ErrInvalidDateReminderTransition
	}
	claimToken = strings.TrimSpace(claimToken)
	if claimToken == "" || claimToken != delivery.ClaimToken {
		return DateReminderDelivery{}, ErrDateReminderClaimToken
	}
	if delivery.ClaimExpiresAt == nil || now.After(*delivery.ClaimExpiresAt) {
		return DateReminderDelivery{}, ErrDateReminderClaimToken
	}

	delivery.Status = DateReminderDeliveryDisplayed
	delivery.DisplayedAt = timePointer(now)
	delivery.CleanupAt = timePointer(now.Add(cleanupAfter))
	delivery.UpdatedAt = now
	return delivery, nil
}

func timePointer(value time.Time) *time.Time {
	copy := value
	return &copy
}
