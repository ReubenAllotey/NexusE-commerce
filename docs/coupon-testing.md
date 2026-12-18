# Coupon integration — staging acceptance checklist

Apply 20261218_0081_coupon_management.sql then 20261218_0082_coupon_checkout.sql (in order, once). Verify with coupon-integration-verification.sql. Deploy application only after both migrations succeed. Do not use production coupon codes or real live charges for first-pass testing.

Use a test campaign with a 20% discount, global limit 5 and per-email limit 2. Minimum subtotal and caps are in GHS but stored as integer pesewas. Disable the test code after testing.

- Signed-in checkout: product subtotal GHS 450, shipping GHS 50; confirm GHS 90 discount, GHS 410 total, GHS 360 payable in pay-later mode. Shipping remains GHS 50.
- Guest checkout: verify six-digit email challenge; wrong/expired code rejected; changed email invalidates the coupon; guest and signed-in uses for the same confirmed email share a limit.
- Check fixed discounts, expiry, minimum product subtotal, invalid codes, price change after quote, remove coupon, discount cap.
- Concurrent final attempts must never exceed 5 reservations/redemptions. Same email must never exceed 2. One mixed ready-stock/preorder checkout reserves one slot and splits the discount without losing pesewas.
- Verify order/payment totals, actual Paystack amount, receipt PDF, confirmation email, admin and customer order details. Verify duplicate callback/webhook doesn't increment usage.
- Interrupt payment return: reservation remains, eventual verified success marks redemption once. Cancel uncharged checkout to release its reservation; for payment history use admin Reconcile cancelled (only terminal failed verified references are accepted). Pending, abandoned or unconfirmed authorizations remain held for safety.
- Test existing shipping credit and coupon together when their sum fits within product subtotal and leaves >= GHS 0.10 due per linked order. Otherwise coupon checkout must fail atomically, preserving cart and existing credits.
- Test changing shipping fee after purchase. Coupon snapshot and product amount must stay unchanged.
- Test non-coupon signed-in, guest, shipping payment, and reminder routes for regressions.

No live database migration or Paystack/Brevo test performed by the development environment.
