import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { createOrderFromCart, getOrderStatusLabel } from "../Profile/ordersStorage";
import {
  defaultSiteBanner,
  normalizeSiteBanner,
} from "../../shared/siteBannerStorage";
import { normalizeAvailabilityType } from "../Products/productData";
import {
  calculateShippingCheckoutSummary,
  normalizeShippingPaymentMode,
  resolveShippingLine,
  SHIPPING_PAYMENT_MODES,
} from "../../shared/shippingCheckout";
import { shippingMinor } from "../../shared/shippingPaymentSelection";
import { estimateCheckoutCreditMinor } from "../../shared/checkoutCredit";
import { getShippingAccounting } from "../../shared/shippingPayment";
import { compactGuestCheckoutRows, normalizeGuestCheckoutPhone } from "../../shared/guestCheckoutPayload";
import { getPaymentAmountCedis } from "../../shared/paymentAmount";
import {
  clearCheckoutDraft,
  clearPaymentSession,
  formatGhanaCedis,
  getMobileNetworkLabel,
  getPaymentMethodLabel,
  loadCheckoutDraft,
  loadPaymentReceipt,
  loadPaymentSession,
  normalizePaymentMethod,
  savePaymentSession,
} from "./paymentStorage";
import {
  initializePaystackCheckout,
  clearGuestCheckoutAttempt,
  resumeGuestCheckout,
  loadOrderBalancePaymentContext,
  loadShippingBalancePaymentContext,
  verifyPaystackTransaction,
} from "./paystackApi";

const MOBILE_NETWORKS = [
  { value: "mtn", label: "MTN Mobile Money" },
  { value: "telecel", label: "Telecel Cash" },
  { value: "airteltigo", label: "AirtelTigo Money" },
];

const PAYSTACK_PENDING_STATUSES = new Set(["pending", "processing", "ongoing", "pay_offline"]);

function clean(value) {
  return String(value ?? "").trim();
}

export function canLoadPaymentContext({ authReady = false, orderId = "", purpose = "", token = "" } = {}) {
  return Boolean(authReady && clean(orderId) && (purpose !== "order-balance" || clean(token)));
}

export function canSubmitPayment({ authReady = false, orderBalanceLoading = false, isSubmitting = false, processing = false } = {}) {
  return Boolean(authReady && !orderBalanceLoading && !isSubmitting && !processing);
}

export function buildPaymentSignInReturnTo(pathname = "", search = "") {
  const safePath = clean(pathname);
  if (safePath !== "/payment") {
    return "/payment";
  }

  const safeSearch = String(search ?? "");
  return `${safePath}${safeSearch.startsWith("?") ? safeSearch : ""}`;
}

function isReasonableEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(value));
}

async function getAccessToken() {
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    return { ok: false, message: error.message || "Unable to restore your session.", accessToken: "" };
  }

  const accessToken = data?.session?.access_token ?? "";

  if (!accessToken) {
    return { ok: false, message: "Please sign in again to continue checkout.", accessToken: "" };
  }

  return { ok: true, accessToken };
}

function resolveCartRows(cartItems = []) {
  return cartItems
    .map((item) => {
      const product =
        item?.name && item?.price && item?.image
          ? item
          : item?.slug
            ? { ...item }
            : null;

        if (!product) {
          return null;
        }

        const quantity = item.quantity ?? 1;
        const availabilityType = normalizeAvailabilityType(
          item.availabilityType ??
            item.availability_type ??
            product?.availabilityType ??
            product?.availability_type,
        );
        const shippingLine = resolveShippingLine(product, item);

        return {
          key: item.cartKey ?? item.slug ?? product.slug ?? product.name,
          product,
          quantity,
          shippingFee: shippingLine.shippingFee,
          shippingFeeStatus: shippingLine.shippingFeeStatus,
          lineSubtotal: shippingLine.lineSubtotal,
          lineShipping: shippingLine.lineShipping,
          hasPendingShipping: shippingLine.hasPendingShipping,
          availabilityType,
          variant: item.variant ?? null,
        };
      })
    .filter(Boolean);
}

function getInitialCheckout(locationState, cartItems, ownerUserId = "") {
  const draft = loadCheckoutDraft(ownerUserId);
  const state = locationState && typeof locationState === "object" ? locationState : {};
  const routeRows = Array.isArray(state.cartRows) && state.cartRows.length > 0 ? state.cartRows : [];
  const draftRows = Array.isArray(draft?.cartRows) && draft.cartRows.length > 0 ? draft.cartRows : [];
  const cartRows = routeRows.length > 0 ? routeRows : draftRows.length > 0 ? draftRows : resolveCartRows(cartItems);
  const shippingAddress = state.shippingAddress ?? draft?.shippingAddress ?? null;
  const shippingPaymentPreference = normalizeShippingPaymentMode(
    state.shippingPaymentPreference ?? draft?.shippingPaymentPreference ?? SHIPPING_PAYMENT_MODES.PAY_LATER,
  );
  const totals = calculateShippingCheckoutSummary(cartRows, shippingPaymentPreference);

  return {
    shippingAddress,
    cartRows,
    totals,
    shippingPaymentPreference,
    draft,
  };
}

function getCallbackUrl(paymentIntent = null) {
  if (typeof window === "undefined") {
    return "/payment/success";
  }

  const callbackUrl = new URL("/payment/success", window.location.origin);
  if ((paymentIntent?.purpose === "order-balance" || paymentIntent?.purpose === "shipping-balance") && paymentIntent.orderId) {
    callbackUrl.searchParams.set("purpose", paymentIntent.purpose);
    callbackUrl.searchParams.set("orderId", paymentIntent.orderId);
    if (paymentIntent.token) callbackUrl.searchParams.set("token", paymentIntent.token);
  }

  return callbackUrl.toString();
}

function getPaymentIntent(search = "") {
  const params = new URLSearchParams(search);
  const purpose = clean(params.get("purpose") ?? params.get("paymentPurpose")).toLowerCase();

  if (purpose !== "shipping-balance" && purpose !== "order-balance") {
    return null;
  }

  const amount = Number(params.get("amount") ?? params.get("balanceDue") ?? 0);

  return {
    purpose,
    orderId: clean(params.get("orderId")),
    itemId: clean(params.get("itemId")),
    shippingMode: clean(params.get("shippingMode")) || "full",
    orderNumber: clean(params.get("orderNumber")),
    token: clean(params.get("token")),
    productName: clean(params.get("productName")),
    shippingFee: clean(params.get("shippingFee")),
    amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    email: clean(params.get("email")),
    name: clean(params.get("name")),
  };
}

function getCheckoutBatchNumber(paymentIntent = null, siteBanner = null) {
  const normalizedBanner = normalizeSiteBanner(siteBanner ?? defaultSiteBanner);

  return clean(paymentIntent?.batchNumber) || clean(normalizedBanner?.announcement?.batchNumber);
}

function getCheckoutEmail(authUser, shippingAddress, paymentIntent = null, targetOrder = null) {
  return clean(
    paymentIntent?.email
      || authUser?.email
      || targetOrder?.customerEmail
      || shippingAddress?.emailAddress,
  );
}

function getCheckoutCustomer(authUser, shippingAddress, paymentIntent = null, targetOrder = null) {
  return {
    id: authUser?.id ?? targetOrder?.customerId ?? shippingAddress?.customerId ?? "guest",
    name: authUser?.name ?? paymentIntent?.name ?? targetOrder?.customerName ?? shippingAddress?.fullName ?? "Guest",
    email: authUser?.email ?? paymentIntent?.email ?? targetOrder?.customerEmail ?? shippingAddress?.emailAddress ?? "",
  };
}

function StatusIcon({ variant }) {
  if (variant === "failed") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 8v5" />
        <path d="M12 16.5h.01" />
        <path d="M10.3 4.5h3.4l7.1 12.2-1.7 2.8H4.9l-1.7-2.8 7.1-12.2Z" />
      </svg>
    );
  }

  if (variant === "success") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 7 9.25 17.75 4 12.5" />
        <path d="M12 2a10 10 0 1 0 10 10" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 6v6l4 2" />
      <path d="M21 12a9 9 0 1 1-3.2-6.9" />
    </svg>
  );
}

function PaymentMethodCard({ value, selected, title, description, onClick, children }) {
  return (
    <button
      type="button"
      className={`payment-method-card${selected ? " is-selected" : ""}`}
      onClick={() => onClick(value)}
    >
      <div className="payment-method-card__top">
        <div>
          <strong>{title}</strong>
          <span>{description}</span>
        </div>
        <span className="payment-method-card__radio" aria-hidden="true" />
      </div>
      {children}
    </button>
  );
}

function PaymentSummary({ shippingAddress, cartRows, totals }) {
  return (
    <section className="payment-summary checkout-order-summary">
      <div className="payment-summary__header">
        <p>Order Summary</p>
        <strong>
          {cartRows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0)} item{cartRows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0) === 1 ? "" : "s"}
        </strong>
      </div>

      <div className="payment-summary__items">
        {cartRows.map((row) => {
          const quantity = Number(row.quantity) || 1;
          const unitPrice = (Number(row.lineSubtotal) || 0) / quantity;
          const shipping = Number(row.lineShipping) || 0;
          const shippingPending = row.hasPendingShipping || row.shippingFeeStatus === "pending";
          const selectedOptions = Array.isArray(row.item?.selectedOptions ?? row.selectedOptions)
            ? (row.item?.selectedOptions ?? row.selectedOptions)
            : [];

          return (
            <article key={row.key} className="payment-summary__item checkout-order-summary__item">
              <img src={row.product.image} alt={row.product.name} />
              <div>
                <strong>{row.product.name}</strong>
                {selectedOptions.length > 0 ? (
                  <span>{selectedOptions.map((option) => `${option.label || option.name || "Option"}: ${option.value || option.optionValue || ""}`).join(" · ")}</span>
                ) : row.variant?.color || row.variant?.size ? (
                  <span>{[row.variant.color, row.variant.size].filter(Boolean).join(" / ")}</span>
                ) : null}
                <span>{quantity} × {formatGhanaCedis(unitPrice)}</span>
                <span>{shippingPending ? "Shipping: To be calculated later" : `Shipping: ${shipping > 0 ? formatGhanaCedis(shipping) : "Free"}`}</span>
              </div>
              <strong>{formatGhanaCedis(Number(row.lineSubtotal) || 0)}</strong>
            </article>
          );
        })}
      </div>

      <div className="payment-summary__rows">
        <div className="payment-summary__row">
          <span>Subtotal</span>
          <strong>{formatGhanaCedis(totals.subtotal)}</strong>
        </div>

        <div className="payment-summary__row">
          <span>Known Shipping</span>
          <strong>{totals.shippingTotal > 0 ? formatGhanaCedis(totals.shippingTotal) : totals.hasPendingShipping ? "Calculated later" : "Free"}</strong>
        </div>

        {totals.couponDiscount > 0 && <div className="payment-summary__row"><span>Coupon ({totals.couponCode})</span><strong>−{formatGhanaCedis(totals.couponDiscount)}</strong></div>}
        {totals.estimatedCredit > 0 && <div className="payment-summary__row"><span>Estimated checkout credit</span><strong>−{formatGhanaCedis(totals.estimatedCredit)}</strong></div>}
        <div className="payment-summary__total">
          <span>Total Order Value</span>
          <strong>{formatGhanaCedis(totals.knownCommercialTotal ?? totals.totalPrice)}</strong>
        </div>

        <div className="payment-summary__row payment-summary__row--payable">
          <span>Amount to Pay Now</span>
          <strong>{formatGhanaCedis(totals.amountPayableNow ?? totals.totalPrice)}</strong>
        </div>

        {(totals.shippingDueLater ?? 0) > 0 ? <div className="payment-summary__row"><span>Shipping Due Later</span><strong>{formatGhanaCedis(totals.shippingDueLater)}</strong></div> : null}
      </div>

      <p className="payment-summary__note">Shipping is calculated per item. Pending fees will be updated later.{totals.estimatedCredit > 0 ? " Credit reduces the amount due now and is confirmed when the order is created." : ""}</p>
    </section>
  );
}

function PaymentProcessing({ title = "Processing Payment", message, amount }) {
  return (
    <section className="payment-processing" aria-live="polite">
      <div className="payment-processing__spinner" aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
      {amount ? <span>{formatGhanaCedis(amount)}</span> : null}
    </section>
  );
}

function PaymentCheckout({
  cartItems = [],
  orders = [],
  ordersLoading = false,
  ordersError = "",
  authUser = null,
  authReady = false,
  siteBanner = null,
  onClearCart = () => {},
  onReplaceOrders = () => {},
  onUpdateOrder = () => {},
  onSaveAddress = async () => ({ ok: false }),
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [checkoutOwnerKey, setCheckoutOwnerKey] = useState(() =>
    clean(location.state?.guestCheckoutOwnerKey) ||
    clean(location.state?.guestCheckoutEmail) ||
    clean(authUser?.id),
  );
  const paymentIntent = useMemo(() => getPaymentIntent(location.search), [location.search]);
  const [orderBalanceContext, setOrderBalanceContext] = useState(null);
  const [orderBalanceLoading, setOrderBalanceLoading] = useState(false);
  const [orderBalanceError, setOrderBalanceError] = useState("");
  const [paymentAuthRequired, setPaymentAuthRequired] = useState(false);
  const checkoutBatchNumber = useMemo(
    () => getCheckoutBatchNumber(paymentIntent, siteBanner),
    [paymentIntent, siteBanner],
  );
  const snapshot = useMemo(
    () => getInitialCheckout(location.state, cartItems, checkoutOwnerKey),
    [cartItems, checkoutOwnerKey, location.state],
  );
  const session = useMemo(
    () => loadPaymentSession(checkoutOwnerKey),
    [checkoutOwnerKey, location.pathname, location.search],
  );
  useEffect(() => {
    let active = true;

    if (paymentIntent?.purpose !== "order-balance" && paymentIntent?.purpose !== "shipping-balance") {
      setOrderBalanceContext(null);
      setOrderBalanceLoading(false);
      setOrderBalanceError("");
      return () => {
        active = false;
      };
    }

    setOrderBalanceLoading(true);
    setOrderBalanceError("");
    setOrderBalanceContext(null);
    setPaymentAuthRequired(false);

    if (!authReady) {
      setOrderBalanceLoading(true);
      return () => {
        active = false;
      };
    }

    if (!canLoadPaymentContext({
      authReady,
      orderId: paymentIntent.orderId,
      purpose: paymentIntent.purpose,
      token: paymentIntent.token,
    })) {
      setOrderBalanceLoading(false);
      setOrderBalanceError("This payment link is invalid or has expired.");
      return () => {
        active = false;
      };
    }

    const loadContext = async () => {
      if (paymentIntent.purpose === "shipping-balance") {
        const sessionResult = await supabase.auth.getSession();
        const accessToken = sessionResult.data?.session?.access_token ?? "";
        if (sessionResult.error || (!paymentIntent.token && !accessToken)) {
          const authError = new Error("Please sign in to access this shipping payment.");
          authError.code = "shipping_auth_required";
          throw authError;
        }

        try {
          return await loadShippingBalancePaymentContext(
            paymentIntent.orderId,
            accessToken ? "" : paymentIntent.token,
            accessToken,
            paymentIntent,
          );
        } catch (error) {
          if (error?.status === 401 && accessToken) {
            error.code = "shipping_auth_required";
            error.message = "Your sign-in session has expired. Please sign in again to continue.";
          }
          throw error;
        }
      }

      return paymentIntent.purpose === "shipping-balance"
        ? loadShippingBalancePaymentContext(paymentIntent.orderId, paymentIntent.token)
        : loadOrderBalancePaymentContext(paymentIntent.orderId, paymentIntent.token);
    };

    void loadContext()
      .then((result) => {
        if (!active) return;
        setOrderBalanceContext(result);
      })
      .catch((requestError) => {
        if (!active) return;
        setPaymentAuthRequired(requestError?.code === "shipping_auth_required");
        setOrderBalanceError(requestError.message || "Unable to load this order payment.");
      })
      .finally(() => {
        if (active) setOrderBalanceLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authReady, authUser?.id, paymentIntent?.orderId, paymentIntent?.purpose, paymentIntent?.token, paymentIntent?.itemId, paymentIntent?.shippingMode, paymentIntent?.amount]);

  const serverOrder = orderBalanceContext?.order
    ? {
        id: orderBalanceContext.order.id,
        orderNumber: orderBalanceContext.order.orderNumber ?? orderBalanceContext.order.order_number,
        customerName: orderBalanceContext.order.customerName ?? orderBalanceContext.order.customer_name,
        customerEmail: orderBalanceContext.order.customerEmail || orderBalanceContext.order.customer_email || orderBalanceContext.order.guestEmail || orderBalanceContext.order.guest_email,
        shippingAddress: orderBalanceContext.order.shippingAddress ?? orderBalanceContext.order.shipping_address_snapshot,
        shippingPaymentMode: orderBalanceContext.order.shipping_payment_mode || orderBalanceContext.order.shippingPaymentMode,
        shippingPaymentStatus: orderBalanceContext.order.shipping_payment_status || orderBalanceContext.order.shippingPaymentStatus,
        items: orderBalanceContext.order.items ?? [],
      }
    : null;
  const targetOrder = useMemo(() => {
    if (!paymentIntent) {
      return null;
    }

    return (
      serverOrder ??
      orders.find((order) => order.id === paymentIntent.orderId) ??
      orders.find((order) => order.orderNumber === paymentIntent.orderNumber) ??
      orders.find(
        (order) =>
          clean(order.paymentReference).toLowerCase() === clean(paymentIntent.orderId).toLowerCase(),
      ) ??
      null
    );
  }, [orders, paymentIntent, serverOrder]);
  const isShippingBalancePayment = paymentIntent?.purpose === "shipping-balance";
  const isOrderBalancePayment = paymentIntent?.purpose === "order-balance";
  const targetShippingAccounting = getShippingAccounting(targetOrder ?? {});
  const displayedShippingBalance = orderBalanceContext?.amountDueNow > 0
    ? Number(orderBalanceContext.amountDueNow)
    : targetShippingAccounting.outstandingShipping > 0
    ? targetShippingAccounting.outstandingShipping
    : paymentIntent?.amount ?? 0;
  const checkoutShippingAddress = isShippingBalancePayment ? targetOrder?.shippingAddress ?? null : snapshot.shippingAddress;
  const checkoutCartRows = isShippingBalancePayment || isOrderBalancePayment ? [] : snapshot.cartRows;
  const checkoutTotals = isShippingBalancePayment || isOrderBalancePayment
    ? {
        subtotal: 0,
        shippingTotal: isShippingBalancePayment ? displayedShippingBalance : paymentIntent?.amount ?? 0,
        totalPrice: isShippingBalancePayment ? displayedShippingBalance : paymentIntent?.amount ?? 0,
        amountPayableNow: isShippingBalancePayment ? displayedShippingBalance : paymentIntent?.amount ?? 0,
        knownCommercialTotal: isShippingBalancePayment ? displayedShippingBalance : paymentIntent?.amount ?? 0,
      }
    : snapshot.totals;
  const shippingPaymentPreference = snapshot.shippingPaymentPreference;

  const [paymentMethod, setPaymentMethod] = useState(() => normalizePaymentMethod(session?.paymentMethod ?? "mobile-money"));
  const [mobileNetwork, setMobileNetwork] = useState(() => session?.paymentNetwork ?? "mtn");
  const [mobileNumber, setMobileNumber] = useState(
    () =>
      session?.paymentPhoneNumber ??
      targetOrder?.shippingAddress?.phoneNumber ??
      snapshot.shippingAddress?.phoneNumber ??
      "",
  );
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [availableCreditMinor, setAvailableCreditMinor] = useState(0);
  useEffect(() => {
    let active = true;
    setAvailableCreditMinor(0);
    if (!authUser?.id || isShippingBalancePayment || isOrderBalancePayment) return () => { active = false; };
    void supabase.auth.getSession().then(async ({data}) => {
      if (!data?.session?.access_token) return;
      const response = await fetch("/api/account/shipping-credits",{headers:{Authorization:`Bearer ${data.session.access_token}`}});
      if (!response.ok) return;
      const result = await response.json();
      if (active) setAvailableCreditMinor(Math.max(0, Number(result.balanceMinor)||0));
    }).catch(()=>{});
    return () => { active = false; };
  }, [authUser?.id,isShippingBalancePayment,isOrderBalancePayment]);
  const [couponCode, setCouponCode] = useState("");
  const [couponMessage, setCouponMessage] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [guestCouponVerification, setGuestCouponVerification] = useState(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const couponEmail = customerEmail.trim().toLowerCase();
  const couponIdentity = authUser?.id || couponEmail;
  const couponCartKey = JSON.stringify(compactGuestCheckoutRows(checkoutCartRows));
  const validCoupon = appliedCoupon?.identity === couponIdentity && appliedCoupon?.cartKey === couponCartKey
    && appliedCoupon?.subtotalMinor === shippingMinor(checkoutTotals.subtotal) ? appliedCoupon : null;
  const couponDiscount = (validCoupon?.discountMinor || 0)/100;
  const guestCouponToken = guestCouponVerification?.email === couponEmail && guestCouponVerification.expiresAt > Date.now() ? guestCouponVerification.token : "";
  async function couponRequest(action,payload) {
    const token = authUser?.id ? (await supabase.auth.getSession()).data?.session?.access_token : "";
    if (authUser?.id && !token) throw new Error("Please sign in again.");
    const response = await fetch("/api/coupons/"+action,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(payload)});
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.message || "Unable to validate coupon.");
    return data;
  }
  async function applyCoupon() {
    if (couponBusy) return;
    setCouponBusy(true); setCouponMessage(""); setAppliedCoupon(null);
    try {
      if (!couponCode.trim()) throw new Error("Enter a coupon code.");
      if (!authUser?.id && !guestCouponToken) {
        setCouponMessage("Verify your email in Customer information first.");
        document.getElementById("payment-email-verification")?.scrollIntoView({block:"center"});
        return;
      }
      const result = await couponRequest("quote",{code:couponCode,email:couponEmail,guestCouponToken,cartRows:compactGuestCheckoutRows(checkoutCartRows),shippingPaymentPreference});
      setAppliedCoupon({...result,identity:couponIdentity,cartKey:couponCartKey}); setCouponMessage("Coupon applied to products only.");
    } catch(error) { setCouponMessage(error.message); }
    finally { setCouponBusy(false); }
  }
  async function sendGuestEmailCode() {
    if (couponBusy) return;
    setCouponBusy(true); setEmailMessage("");
    try {
      if (!isReasonableEmail(couponEmail)) throw new Error("Enter a valid email address first.");
      const result = await couponRequest("send-code", {email:couponEmail});
      setGuestCouponVerification({email:couponEmail,challengeId:result.challengeId});
      setVerificationCode("");
      setEmailMessage("Check your inbox and spam folder for your six-digit code.");
    } catch(error) { setEmailMessage(error.message); }
    finally { setCouponBusy(false); }
  }
  async function verifyCouponEmail() {
    if (couponBusy) return;
    setCouponBusy(true); setEmailMessage("");
    try {
      const verified = await couponRequest("verify-code",{email:couponEmail,challengeId:guestCouponVerification?.challengeId,verificationCode});
      setGuestCouponVerification({email:couponEmail,token:verified.token,expiresAt:Date.now()+29*60*1000});
      setVerificationCode("");
      setEmailMessage("Email verified. You can continue to payment.");
    } catch(error) { setEmailMessage(error.message); }
    finally { setCouponBusy(false); }
  }
  function removeCoupon() { setCouponCode(""); setAppliedCoupon(null); setCouponMessage(""); }

  const [agreeToTerms, setAgreeToTerms] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    const nextOwnerKey =
      clean(location.state?.guestCheckoutOwnerKey) ||
      clean(location.state?.guestCheckoutEmail) ||
      clean(authUser?.id);

    if (nextOwnerKey && nextOwnerKey !== checkoutOwnerKey) {
      setCheckoutOwnerKey(nextOwnerKey);
    }
  }, [authUser?.id, checkoutOwnerKey, location.state?.guestCheckoutEmail, location.state?.guestCheckoutOwnerKey]);

  const shippingAddress = checkoutShippingAddress;
  const cartRows = checkoutCartRows;
  // Mirror the per-order cap for an estimate; the database is authoritative.
  const creditGroups = new Map();
  for (const row of checkoutCartRows) {
    const kind = row.availabilityType === "preorder" ? "preorder" : "ready";
    const group = creditGroups.get(kind) || {subtotal:0,shipping:0};
    group.subtotal += shippingMinor(row.lineSubtotal);
    group.shipping += shippingMinor(row.lineShipping);
    creditGroups.set(kind,group);
  }
  const estimatedCredit = estimateCheckoutCreditMinor([...creditGroups.values()], shippingPaymentPreference, validCoupon?.discountMinor, availableCreditMinor)/100;
  const totals = {...checkoutTotals,estimatedCredit,couponDiscount,couponCode:validCoupon?.code,
    knownCommercialTotal:Math.max(0,checkoutTotals.knownCommercialTotal-estimatedCredit-couponDiscount),
    amountPayableNow:Math.max(0,checkoutTotals.amountPayableNow-estimatedCredit-couponDiscount),
    totalPrice:Math.max(0,checkoutTotals.totalPrice-estimatedCredit-couponDiscount)};
  const summaryTotal = isShippingBalancePayment
    ? displayedShippingBalance
    : isOrderBalancePayment
      ? Number(orderBalanceContext?.amountDueNow) || 0
      : totals.totalPrice ?? totals.total ?? 0;
  const summaryAmount = formatGhanaCedis(summaryTotal);
  const checkoutEmail = getCheckoutEmail(authUser, shippingAddress, paymentIntent, targetOrder);
  const checkoutCustomer = getCheckoutCustomer(authUser, shippingAddress, paymentIntent, targetOrder);

  useEffect(() => {
    setCustomerName(
      clean(location.state?.customerName) ||
        (checkoutCustomer.name === "Guest" ? "" : checkoutCustomer.name),
    );
    setCustomerEmail(clean(location.state?.customerEmail) || checkoutEmail);
    setCustomerPhone(
      clean(location.state?.customerPhone) ||
        shippingAddress?.phoneNumber ||
        authUser?.phoneNumber ||
        "",
    );
  }, [
    authUser?.id,
    authUser?.phoneNumber,
    checkoutEmail,
    checkoutCustomer.name,
    location.state?.customerEmail,
    location.state?.customerName,
    location.state?.customerPhone,
    shippingAddress?.phoneNumber,
  ]);

  useEffect(() => {
    if (!isShippingBalancePayment && !isOrderBalancePayment && (!shippingAddress || cartRows.length === 0)) {
      navigate("/shipping-address", { replace: true });
    }
  }, [cartRows.length, isOrderBalancePayment, isShippingBalancePayment, navigate, shippingAddress]);

  useEffect(() => {
    if (session?.paymentMethod) {
      setPaymentMethod(normalizePaymentMethod(session.paymentMethod));
    }
  }, [session?.paymentMethod]);

  if (ordersLoading) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <PaymentProcessing
            title="Loading orders"
            message="We are fetching your order history from Supabase before checkout."
          />
        </div>
      </main>
    );
  }

  if (isOrderBalancePayment && orderBalanceLoading) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <PaymentProcessing
            title="Loading payment"
            message="We are securely loading the outstanding balance for this order."
          />
        </div>
      </main>
    );
  }

  if (isOrderBalancePayment && (orderBalanceError || !orderBalanceContext)) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <section className="shipping-empty">
            <h1>Unable to load this payment</h1>
            <p>{orderBalanceError || "This payment link is invalid or has expired."}</p>
          </section>
        </div>
      </main>
    );
  }

  if (ordersError) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <section className="shipping-empty">
            <h1>Unable to load orders right now.</h1>
            <p>{ordersError}</p>
          </section>
        </div>
      </main>
    );
  }

  const mobileReady = clean(mobileNetwork) && clean(mobileNumber).length >= 9;
  const hasReadyStockItems = cartRows.some((row) => row.availabilityType === "ready_stock");
  const hasPendingShipping = cartRows.some((row) => row.hasPendingShipping || row.shippingFeeStatus === "pending");
  const canSubmit = canSubmitPayment({ authReady, orderBalanceLoading, isSubmitting, processing });

  const handlePaymentSignIn = () => {
    navigate("/register/login", {
      state: {
        returnTo: buildPaymentSignInReturnTo(location.pathname, location.search),
      },
    });
  };

  async function handleSubmit(event) {
    event.preventDefault();

    if (couponBusy) return;
    if (!isShippingBalancePayment && !isOrderBalancePayment && couponCode.trim() && !validCoupon) {
      setCouponMessage("Apply or remove the coupon before paying.");
      setError("Apply or remove the coupon before paying.");
      return;
    }
    if (validCoupon && summaryTotal < 0.10) {setError("The coupon and credit must leave at least GHS 0.10 payable. Remove the coupon or choose another.");return;}
    const nextFieldErrors = {};
    if (!isShippingBalancePayment && !isOrderBalancePayment && !shippingAddress?.region) nextFieldErrors.shippingAddress = "Please select a delivery region.";
    if (!isShippingBalancePayment && !isOrderBalancePayment && !shippingAddress?.city && !shippingAddress?.deliveryLocation) {
      nextFieldErrors.shippingAddress = "Please select a delivery location.";
    }
    if (!customerName.trim()) nextFieldErrors.customerName = "Full name is required.";
    if (!isShippingBalancePayment && !customerPhone.trim()) nextFieldErrors.customerPhone = "Phone number is required.";
    else if (!authUser && !isShippingBalancePayment && !isOrderBalancePayment && !normalizeGuestCheckoutPhone(customerPhone)) {
      nextFieldErrors.customerPhone = "Enter a valid phone / WhatsApp number.";
    }
    if (!customerEmail.trim()) nextFieldErrors.customerEmail = "Email address is required.";
    else if (!isReasonableEmail(customerEmail)) nextFieldErrors.customerEmail = "Enter a valid email address.";
    if (paymentMethod === "mobile-money" && !mobileReady) {
      nextFieldErrors.mobileNumber = "Enter a valid mobile money number.";
    }
    if (!agreeToTerms) nextFieldErrors.agreeToTerms = "Please confirm your order details and delivery address.";

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError("Please review the highlighted fields before continuing.");
      window.requestAnimationFrame(() => {
        document.getElementById(`payment-${Object.keys(nextFieldErrors)[0]}`)?.focus();
      });
      return;
    }

    setFieldErrors({});
    if (isShippingBalancePayment && summaryTotal <= 0) {
      setError("No shipping balance is due for this order.");
      return;
    }

    setError("");
    setProcessing(true);
    setIsSubmitting(true);

    let pendingOrder = null;
    let authoritativeAmount = summaryTotal;

    try {
      const checkoutCustomerName = customerName.trim();
      const checkoutCustomerEmail = customerEmail.trim().toLowerCase();
      const checkoutCustomerPhone = customerPhone.trim();

      if (isOrderBalancePayment) {
        const initResponse = await initializePaystackCheckout(
          {
            orderId: paymentIntent.orderId,
            paymentPurpose: "order-balance",
            paymentToken: paymentIntent.token,
            paymentMethod,
            paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
            paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
            callbackUrl: getCallbackUrl(paymentIntent),
          },
          { accessToken: "" },
        );
        const paystackData = initResponse?.data ?? {};
        const paymentReference = clean(paystackData.reference);
        const authorizationUrl = clean(paystackData.authorization_url);
        const accessCode = clean(paystackData.access_code);
        if (!paymentReference || !authorizationUrl) {
          throw new Error("Paystack did not return a valid checkout link.");
        }

        savePaymentSession({
          id: session?.id ?? `session-${Date.now()}`,
          orderId: paymentIntent.orderId,
          orderNumber: paymentIntent.orderNumber,
          paymentReference,
          paymentMethod,
          paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
          paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
          paymentPurpose: "order-balance",
          status: "initiated",
          paystackAccessCode: accessCode,
          paystackAuthorizationUrl: authorizationUrl,
          customerName: checkoutCustomer.name,
          customerEmail: checkoutEmail,
          amount: Number(initResponse?.amountDueNow) || checkoutTotals.totalPrice,
          amountInPesewas: Math.round((Number(initResponse?.amountDueNow) || checkoutTotals.totalPrice) * 100),
          createdAt: session?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }, checkoutOwnerKey);

        window.location.assign(authorizationUrl);
        return;
      }

      if (!authUser && !isShippingBalancePayment && !isOrderBalancePayment) {
        const initResponse = await initializePaystackCheckout(
          {
            callbackUrl: getCallbackUrl(paymentIntent),
            guestCheckout: true,
            guestCheckoutEmail: checkoutCustomerEmail,
            guestCouponToken,
            ...(validCoupon?{couponCode:validCoupon.code,couponSubtotalMinor:validCoupon.subtotalMinor,couponDiscountMinor:validCoupon.discountMinor}:{}),
            guestCheckoutName: checkoutCustomerName,
            guestCheckoutPhone: checkoutCustomerPhone,
            guestCheckoutOwnerKey: checkoutOwnerKey,
            batchNumber: checkoutBatchNumber,
            shippingAddress,
            cartRows,
            totals,
            shippingPaymentPreference,
            paymentPurpose: "order",
            paymentMethod,
            paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
            paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
          },
          { accessToken: "" },
        );

        const guestCheckout = initResponse?.guestCheckout ?? initResponse?.data?.guestCheckout ?? null;
        const paystackData = initResponse?.data ?? {};
        const paymentReference = clean(paystackData.reference || guestCheckout?.paymentReference);
        const authorizationUrl = clean(paystackData.authorization_url || guestCheckout?.authorizationUrl);
        const accessCode = clean(paystackData.access_code || guestCheckout?.accessCode);
        const guestCheckoutId = clean(guestCheckout?.id || initResponse?.guestCheckoutId || `guest-${Date.now()}`);
        authoritativeAmount = Number(guestCheckout?.amountDueNow) || Number(paystackData.amount ?? 0) / 100 || summaryTotal;

        if (!paymentReference) {
          throw new Error("Paystack did not return a valid checkout link.");
        }

        pendingOrder = {
          id: guestCheckout?.orderId || guestCheckoutId,
          orderNumber: clean(guestCheckout?.orderNumber) || `GUEST-${Date.now()}`,
          customerId: "guest",
          customerName: checkoutCustomerName,
          customerEmail: checkoutCustomerEmail,
          batchNumber: checkoutBatchNumber,
          shippingAddress,
          total: authoritativeAmount,
          subtotal: totals.subtotal ?? 0,
          shippingTotal: totals.shippingTotal ?? summaryTotal,
          status: "pending_payment",
          paymentStatus: "pending",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        savePaymentSession(
          {
            id: session?.id ?? `session-${Date.now()}`,
            guestCheckout: true,
            guestAttemptStorageKey: initResponse?.guestAttemptStorageKey,
            guestCheckoutId,
            orderId: pendingOrder.id,
            orderNumber: pendingOrder.orderNumber,
            paymentReference,
            guestAccessToken: clean(guestCheckout?.accessToken),
            paymentMethod,
            paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
            paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
            paymentPurpose: "order",
            batchNumber: checkoutBatchNumber,
            shippingBalanceDue: 0,
            status: "initiated",
            paystackAccessCode: accessCode,
            paystackAuthorizationUrl: authorizationUrl,
            shippingAddress,
            cartRows,
            totals,
            customerId: "guest",
            customerName: checkoutCustomer.name,
            customerEmail: checkoutEmail,
            amount: authoritativeAmount,
            amountInPesewas: Math.round(authoritativeAmount * 100),
            topUpOrderId: "",
          guestCheckoutEmail: checkoutCustomerEmail,
          guestCheckoutName: checkoutCustomerName,
            createdAt: session?.createdAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          checkoutOwnerKey,
        );

        if (authorizationUrl) window.location.assign(authorizationUrl);
        else navigate(`/payment/callback?reference=${encodeURIComponent(paymentReference)}`, {replace:true});
        return;
      }

    const tokenResult = isShippingBalancePayment && paymentIntent.token && !authUser?.id
      ? { ok: true, accessToken: "" }
      : await getAccessToken();

      if (!tokenResult.ok) {
        throw new Error(tokenResult.message);
      }

      if (isShippingBalancePayment) {
        pendingOrder = {
          ...(targetOrder ?? {}),
          id: targetOrder?.id ?? paymentIntent?.orderId ?? `topup-${Date.now()}`,
          orderNumber: targetOrder?.orderNumber ?? paymentIntent?.orderNumber ?? `ORD-TOPUP-${Date.now()}`,
          customerId: targetOrder?.customerId ?? checkoutCustomer.id,
          customerName: targetOrder?.customerName ?? checkoutCustomer.name,
          customerEmail: targetOrder?.customerEmail ?? checkoutEmail,
          batchNumber: targetOrder?.batchNumber ?? checkoutBatchNumber,
          shippingAddress: targetOrder?.shippingAddress ?? shippingAddress,
          total: summaryTotal,
          subtotal: targetOrder?.subtotal ?? 0,
          shippingTotal: summaryTotal,
          status: targetOrder?.status ?? "processing",
          paymentStatus: targetOrder?.paymentStatus ?? "pending",
          createdAt: targetOrder?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else {
        let resolvedShippingAddressId = shippingAddress?.id ?? "";
        if (authUser && typeof onSaveAddress === "function") {
          const addressResult = await onSaveAddress({
            ...shippingAddress,
            id: resolvedShippingAddressId,
            fullName: checkoutCustomerName,
            phoneNumber: checkoutCustomerPhone,
            emailAddress: checkoutCustomerEmail,
            country: "Ghana",
            region: shippingAddress.region,
            city: shippingAddress.city || shippingAddress.deliveryLocation,
            landmark: shippingAddress.landmark ?? "",
          });
          if (!addressResult?.ok) {
            throw new Error(addressResult?.message || "Unable to save your customer details.");
          }
          resolvedShippingAddressId = addressResult.address?.id || resolvedShippingAddressId;
        }

        const createResult = await createOrderFromCart({
          shippingAddressId: resolvedShippingAddressId,
          batchNumber: checkoutBatchNumber,
          shippingPaymentPreference,
          coupon: validCoupon,
        });

        if (!createResult.ok || !createResult.order) {
          throw new Error(createResult.message || "Unable to create your order right now.");
        }

        pendingOrder = createResult.order;
        authoritativeAmount = Number(createResult.combined?.amountDueNow) || summaryTotal;
        if (typeof onReplaceOrders === "function") {
          const createdOrders = createResult.orders?.length ? createResult.orders : [pendingOrder];
          const createdIds = new Set(createdOrders.map((order) => order.id));
          onReplaceOrders((current = []) => [
            ...createdOrders,
            ...current.filter((order) => !createdIds.has(order.id)),
          ]);
        }
        if (Math.round(authoritativeAmount * 100) > Math.round(summaryTotal * 100) && !window.confirm(`Your confirmed order amount is ${formatGhanaCedis(authoritativeAmount)}. Continue to Paystack?`)) throw new Error("Order saved. Payment was not started. View the order in your account.");
      }

      const initializationPayload = {
        callbackUrl: getCallbackUrl(paymentIntent),
        orderId: pendingOrder.id,
        orderNumber: pendingOrder.orderNumber,
        paymentPurpose: isShippingBalancePayment ? "shipping-balance" : "order",
        paymentToken: isShippingBalancePayment && !authUser?.id ? paymentIntent.token : undefined,
        paymentMethod,
        paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
        paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
        shippingBalanceDue: isShippingBalancePayment ? summaryTotal : 0,
        shippingItemId: isShippingBalancePayment ? paymentIntent.itemId : undefined,
        shippingMode: isShippingBalancePayment ? paymentIntent.shippingMode : undefined,
        shippingPaymentPreference,
        batchNumber: pendingOrder.batchNumber ?? checkoutBatchNumber,
      };

      let initResponse;
      try {
        initResponse = await initializePaystackCheckout(
          initializationPayload,
          { accessToken: tokenResult.accessToken },
        );
      } catch (initializationError) {
        if (initializationError?.status !== 401 || !authUser?.id) {
          throw initializationError;
        }

        const refreshedSessionResult = await supabase.auth.refreshSession();
        const refreshedAccessToken = refreshedSessionResult.data?.session?.access_token ?? "";
        if (refreshedSessionResult.error || !refreshedAccessToken) {
          setPaymentAuthRequired(true);
          setOrderBalanceContext(null);
          initializationError.code = "shipping_auth_required";
          initializationError.message = "Your sign-in session has expired. Please sign in again to continue.";
          throw initializationError;
        }

        try {
          initResponse = await initializePaystackCheckout(
            initializationPayload,
            { accessToken: refreshedAccessToken },
          );
        } catch (retryError) {
          if (retryError?.status === 401) {
            setPaymentAuthRequired(true);
            setOrderBalanceContext(null);
            retryError.code = "shipping_auth_required";
            retryError.message = "Your sign-in session has expired. Please sign in again to continue.";
          }
          throw retryError;
        }
      }

      const paystackData = initResponse?.data ?? {};
      const paymentReference = clean(paystackData.reference);
      const authorizationUrl = clean(paystackData.authorization_url);
      const accessCode = clean(paystackData.access_code);

      if (!paymentReference || !authorizationUrl) {
        throw new Error("Paystack did not return a valid checkout link.");
      }

      savePaymentSession(
        {
          id: session?.id ?? `session-${Date.now()}`,
          orderId: pendingOrder.id,
          orderNumber: pendingOrder.orderNumber,
          paymentReference,
          paymentMethod,
          paymentNetwork: paymentMethod === "mobile-money" ? mobileNetwork : "",
          paymentPhoneNumber: paymentMethod === "mobile-money" ? mobileNumber : "",
          paymentPurpose: isShippingBalancePayment ? "shipping-balance" : "order",
          shippingPaymentToken: isShippingBalancePayment ? paymentIntent.token : "",
          shippingBalanceDue: isShippingBalancePayment ? summaryTotal : 0,
          status: "initiated",
          paystackAccessCode: accessCode,
          paystackAuthorizationUrl: authorizationUrl,
          shippingAddress,
          cartRows,
          totals,
          customerId: checkoutCustomer.id,
          customerName: checkoutCustomer.name,
          customerEmail: checkoutEmail,
          batchNumber: pendingOrder.batchNumber ?? checkoutBatchNumber,
          amount: authoritativeAmount,
          amountInPesewas: Math.round(authoritativeAmount * 100),
          topUpOrderId: isShippingBalancePayment ? pendingOrder.id : "",
          createdAt: session?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        checkoutOwnerKey,
      );

      window.location.assign(authorizationUrl);
    } catch (checkoutError) {
      const checkoutMessage = checkoutError instanceof Error ? checkoutError.message : "Unable to start Paystack checkout.";
      const savedOrderInterrupted = Boolean(authUser?.id && pendingOrder?.id && !isShippingBalancePayment && !isOrderBalancePayment);
      setError(savedOrderInterrupted && !/order saved/i.test(checkoutMessage)
        ? `${checkoutMessage} Your order ${pendingOrder.orderNumber || ""} was saved. Go to My Orders to continue with that order; do not create a new one.`
        : checkoutMessage);
      if (checkoutError?.code === "guest_email_verification_required" || /verify your email/i.test(checkoutError?.message || "")) {
        setGuestCouponVerification(null); setVerificationCode(""); setEmailMessage(checkoutError.message);
        window.setTimeout(()=>document.getElementById("payment-email-verification")?.scrollIntoView({block:"center"}),100);
      }
      setProcessing(false);
      setIsSubmitting(false);
    }
  }

  // Existing-order reminder payments are hydrated from the signed link and
  // must not depend on cart or delivery-address checkout state.
  if (!isShippingBalancePayment && !isOrderBalancePayment && (!shippingAddress || cartRows.length === 0)) {
    return <Navigate to="/shipping-address" replace />;
  }

  if ((isShippingBalancePayment || isOrderBalancePayment) && !orderBalanceContext) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          {paymentAuthRequired ? (
            <section className="payment-link-state payment-auth-recovery" role="alert" aria-live="polite">
              <p className="payment-auth-recovery__eyebrow">Secure payment access</p>
              <h1>Sign in to continue your payment</h1>
              <p>Please sign into the account associated with this order. You will automatically return to this payment page after signing in.</p>
              <button type="button" className="payment-button payment-button--primary" onClick={handlePaymentSignIn}>
                Sign In and Continue Payment
              </button>
              {isShippingBalancePayment && <Link to="/profile/shipments">Go to Shipments</Link>}
            </section>
          ) : (
            <section className="payment-link-state" role="alert" aria-live="polite">
              <h1>{orderBalanceLoading ? "Loading secure payment link" : "Payment link unavailable"}</h1>
              <p>
                {orderBalanceLoading
                  ? "We are validating the order and current payment balance."
                  : orderBalanceError || "This payment link is invalid or has expired."}
              </p>
              {!orderBalanceLoading ? (
                <p>
                  {isShippingBalancePayment
                    ? "This secure payment link may have expired or is not authorized for this order. Sign in to Shipments to choose an item and pay manually."
                    : "Please request a new payment link or sign in to access your order."}
                </p>
              ) : null}
              {isShippingBalancePayment && !orderBalanceLoading && <Link to="/profile/shipments" className="payment-button payment-button--primary">Go to Shipments</Link>}
            </section>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="payment-page">
      <div className="payment-shell">
        <nav className="payment-breadcrumb" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span aria-hidden="true">&rsaquo;</span>
          {isShippingBalancePayment ? <><Link to="/profile/shipments">Shipments</Link><span aria-hidden="true">&rsaquo;</span></> : <>
          <Link
            to="/cart"
            state={{
              shippingAddress,
              customerName,
              customerPhone,
              customerEmail,
              shippingPaymentPreference,
            }}
          >
            Back to Cart
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <Link to="/shipping-address">Delivery Location</Link>
          <span aria-hidden="true">&rsaquo;</span>
          </>}
          <span aria-current="page">{isShippingBalancePayment ? "Shipping payment" : "Checkout"}</span>
        </nav>

        <header className="payment-header">
          <div>
            <p>Secure checkout</p>
            <h1>{isShippingBalancePayment ? "Shipping payment checkout" : "Checkout"}</h1>
          </div>

          <div className="payment-header__meta">
            <span>
              {isShippingBalancePayment ? "Shipping payment" : `${cartRows.length} item${cartRows.length === 1 ? "" : "s"} ready`}
            </span>
            <strong>{summaryAmount}</strong>
          </div>
        </header>

        {processing ? (
          <PaymentProcessing
            amount={summaryTotal}
            message="Please do not close or refresh this page while we connect you to Paystack."
          />
        ) : null}

        <section className="payment-layout">
          <div className="payment-main">
            <section className="checkout-card-flow">
              <div className="payment-panel__header checkout-legacy-header">
                <div>
                  <p className="payment-panel__eyebrow">Select a method</p>
                  <h2>Choose one payment option</h2>
                </div>
                <span className="payment-panel__secure">
                  <span aria-hidden="true">🔒</span> Secure and encrypted payment
                </span>
              </div>

              <>
                {!isOrderBalancePayment && !isShippingBalancePayment ? <section id="payment-shippingAddress" className={`checkout-info-card checkout-info-card--location${fieldErrors.shippingAddress ? " has-error" : ""}`}>
                  <div className="checkout-info-card__heading">
                    <span className="checkout-info-card__icon" aria-hidden="true">⌖</span>
                    <div>
                      <p className="payment-panel__eyebrow">Delivery Location</p>
                      <h2>{shippingAddress?.region || "Region not selected"}</h2>
                    </div>
                  </div>
                  <div className="checkout-info-card__details">
                    <strong>{shippingAddress?.city || shippingAddress?.deliveryLocation || "Delivery location not selected"}</strong>
                    {shippingAddress?.landmark ? <span>{shippingAddress.landmark}</span> : null}
                    <span>{shippingAddress?.country || "Ghana"}</span>
                  </div>
                  <Link
                    to="/shipping-address"
                    state={{
                      cartRows,
                      shippingPaymentPreference,
                      customerName,
                      customerPhone,
                      customerEmail,
                    }}
                    className="checkout-info-card__link"
                  >
                    Change
                  </Link>
                  {fieldErrors.shippingAddress ? <p className="payment-field__error">{fieldErrors.shippingAddress}</p> : null}
                </section> : (
                  <section className="checkout-info-card checkout-info-card--location">
                    <div className="checkout-info-card__heading">
                      <div>
                        <p className="payment-panel__eyebrow">{isShippingBalancePayment ? "Shipping payment" : "Outstanding order payment"}</p>
                        <h2>{targetOrder?.orderNumber || paymentIntent?.orderNumber || "Secure payment link"}</h2>
                      </div>
                    </div>
                    <div className="checkout-info-card__details">
                      <strong>Amount due: {formatGhanaCedis(summaryTotal)}</strong>
                      <span>Payment amount will be checked against the order on the server.</span>
                    </div>
                  </section>
                )}

                <section className="checkout-info-card checkout-info-card--customer">
                  <div className="payment-panel__header">
                    <div>
                      <p className="payment-panel__eyebrow">Customer information</p>
                      <h2>Who should we contact?</h2>
                    </div>
                  </div>
                  <div className="payment-grid">
                    <label className="payment-field">
                        <span>Full Name <em aria-hidden="true">*</em></span>
                      <input
                          id="payment-customerName"
                        type="text"
                        value={customerName}
                          onChange={(event) => {
                            setCustomerName(event.target.value);
                            setFieldErrors((current) => ({ ...current, customerName: "" }));
                          }}
                          aria-invalid={Boolean(fieldErrors.customerName)}
                        aria-describedby={fieldErrors.customerName ? "payment-customerName-error" : undefined}
                        autoComplete="name"
                        required
                      />
                        {fieldErrors.customerName ? <small id="payment-customerName-error" className="payment-field__error">{fieldErrors.customerName}</small> : null}
                    </label>
                    <label className="payment-field">
                        <span>Phone / WhatsApp Number {!isShippingBalancePayment && <em aria-hidden="true">*</em>}</span>
                      <input
                          id="payment-customerPhone"
                        type="tel"
                        value={customerPhone}
                          onChange={(event) => {
                            setCustomerPhone(event.target.value);
                            setFieldErrors((current) => ({ ...current, customerPhone: "" }));
                          }}
                          aria-invalid={Boolean(fieldErrors.customerPhone)}
                        aria-describedby={fieldErrors.customerPhone ? "payment-customerPhone-error" : undefined}
                        autoComplete="tel"
                        required={!isShippingBalancePayment}
                      />
                        {fieldErrors.customerPhone ? <small id="payment-customerPhone-error" className="payment-field__error">{fieldErrors.customerPhone}</small> : null}
                    </label>
                    <label className="payment-field payment-field--full">
                      <span>Email Address <em aria-hidden="true">*</em></span>
                      <input
                        id="payment-customerEmail"
                        type="email"
                        value={customerEmail}
                        onChange={(event) => {
                          setCustomerEmail(event.target.value);
                          setGuestCouponVerification(null); setVerificationCode(""); setEmailMessage("");
                          setFieldErrors((current) => ({ ...current, customerEmail: "" }));
                        }}
                        aria-invalid={Boolean(fieldErrors.customerEmail)}
                        aria-describedby={fieldErrors.customerEmail ? "payment-customerEmail-error" : undefined}
                        autoComplete="email"
                        placeholder="e.g. customer@example.com"
                        required
                      />
                      {fieldErrors.customerEmail ? <small id="payment-customerEmail-error" className="payment-field__error">{fieldErrors.customerEmail}</small> : null}
                    </label>
                  </div>
                  {!authUser?.id && !isShippingBalancePayment && !isOrderBalancePayment && (
                    <div id="payment-email-verification" className="checkout-email-verification">
                      <div><strong>Verify your email {guestCouponToken ? "✓" : <em aria-hidden="true">*</em>}</strong>
                      <p>{guestCouponToken ? "Verified for this checkout." : "This protects access to your order and account."}</p></div>
                      {!guestCouponToken && <>
                        {guestCouponVerification?.email === couponEmail && guestCouponVerification.challengeId && !guestCouponVerification.token ? (
                          <div className="checkout-coupon-card__form">
                            <input aria-label="Email verification code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} placeholder="6-digit code" value={verificationCode} onChange={e=>setVerificationCode(e.target.value.replace(/[^0-9]/g,""))}/>
                            <button type="button" disabled={couponBusy || verificationCode.length!==6} onClick={verifyCouponEmail}>Verify code</button>
                          </div>
                        ) : null}
                        <button type="button" className="checkout-email-verification__send" disabled={couponBusy} onClick={sendGuestEmailCode}>{guestCouponVerification?.challengeId ? "Resend code" : "Send verification code"}</button>
                      </>}
                      {emailMessage && <p role="status">{emailMessage}</p>}
                    </div>
                  )}
                </section>

                {isShippingBalancePayment ? (
                  <section className="payment-summary payment-summary--topup">
                    <div className="payment-summary__header">
                      <p>Shipping balance</p>
                      <strong>{orderBalanceContext?.selectedItem?.product_name || targetOrder?.orderNumber || "Shipping balance"}</strong>
                    </div>
                    <div className="payment-summary__rows">
                      <div className="payment-summary__row">
                        <span>Outstanding balance</span><strong>{formatGhanaCedis(orderBalanceContext?.selectedBalance ?? summaryTotal)}</strong></div><div className="payment-summary__row"><span>Pay now ({paymentIntent?.shippingMode === "partial" ? "partial" : "full"})</span><strong>{formatGhanaCedis(summaryTotal)}</strong>
                      </div>
                    </div>
                  </section>
            ) : isOrderBalancePayment ? (
              <section className="payment-summary payment-summary--topup">
                <div className="payment-summary__header">
                  <p>Order payment</p>
                  <strong>{paymentIntent?.orderNumber || "Outstanding balance"}</strong>
                </div>
                <div className="payment-summary__rows">
                  <div className="payment-summary__row">
                    <span>Outstanding balance</span>
                    <strong>{formatGhanaCedis(summaryTotal)}</strong>
                  </div>
                </div>
              </section>
            ) : (
              <PaymentSummary shippingAddress={shippingAddress} cartRows={cartRows} totals={totals} />
            )}

            {!isShippingBalancePayment && !isOrderBalancePayment && <>
            <section className="checkout-info-card checkout-phase-card checkout-coupon-card">
              <div className="checkout-phase-card__header">
                <span className="checkout-phase-card__icon" aria-hidden="true">%</span>
                <h2>Coupon Code</h2>
              </div>
              <div className="checkout-coupon-card__form">
                <input
                  type="text"
                  value={couponCode}
                  onChange={(event) => {
                    setCouponCode(event.target.value.toUpperCase());
                    setAppliedCoupon(null);
                    setCouponMessage("");
                  }}
                  maxLength={32}
                  disabled={couponBusy || Boolean(validCoupon)}
                  placeholder="Enter coupon code"
                  aria-label="Coupon code"
                />
                <button
                  type="button"
                  disabled={couponBusy}
                  onClick={validCoupon ? removeCoupon : applyCoupon}
                >
                  {couponBusy ? "Please wait…" : validCoupon ? "Remove" : "Apply"}
                </button>
              </div>
              {couponMessage ? <p className="checkout-phase-card__message" role="status">{couponMessage}</p> : null}
              {appliedCoupon && !validCoupon && <p role="alert">Your cart or email changed. Apply the coupon again.</p>}
            </section>

            <section className="checkout-info-card checkout-phase-card checkout-delivery-card">
              <div className="checkout-phase-card__header">
                <span className="checkout-phase-card__icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" focusable="false">
                    <path d="M3 6.5h11v10H3zM14 10h3.5l3.5 3.5v3H14z" />
                    <path d="M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
                  </svg>
                </span>
                <h2>Delivery &amp; Shipping</h2>
              </div>
              <div className="checkout-delivery-card__groups">
                {hasReadyStockItems ? (
                  <div className="checkout-delivery-card__group">
                    <strong>Ready Stock</strong>
                    <p>Available items will proceed to delivery after order processing and payment confirmation.</p>
                  </div>
                ) : null}
                <div className="checkout-delivery-card__group checkout-delivery-card__group--preorder">
                  <strong>Preorder Items</strong>
                  <p>Delivery takes 6–9 weeks after monthly orders are closed.</p>
                  <p>Air shipment: approximately 2 weeks.</p>
                </div>
              </div>
              {hasPendingShipping ? <p className="checkout-phase-card__message">Shipping fees marked as pending will be communicated when available.</p> : null}
              <p className="checkout-phase-card__note">Contact us for more information about delivery options.</p>
            </section>

            </>}
            <section className="checkout-info-card checkout-phase-card checkout-payment-info-card">
              <div className="checkout-phase-card__header">
                <span className="checkout-phase-card__icon" aria-hidden="true">&#128274;</span>
                <h2>Payment Method</h2>
              </div>
              <strong>Secure payment via Paystack</strong>
              <p>Mobile Money and Cards</p>
            </section>

            </>

                <section className="payment-panel">
                  <div className="payment-panel__header">
                    <div>
                      <p className="payment-panel__eyebrow">Payment</p>
                      <h2>Payment controls</h2>
                    </div>
                    <span className="payment-panel__secure">Secure and encrypted payment</span>
                  </div>
                  <form className="payment-form" onSubmit={handleSubmit}>

                <div className="payment-methods">
                  <PaymentMethodCard
                    value="mobile-money"
                    selected={paymentMethod === "mobile-money"}
                    title="Mobile Money"
                    description="MTN, Telecel Cash, AirtelTigo Money"
                    onClick={(value) => {
                      setError("");
                      setPaymentMethod(value);
                    }}
                  >
                    <div className="payment-method-card__list">
                      <span>MTN Mobile Money</span>
                      <span>Telecel Cash</span>
                      <span>AirtelTigo Money</span>
                    </div>
                  </PaymentMethodCard>

                  <PaymentMethodCard
                    value="card"
                    selected={paymentMethod === "card"}
                    title="Debit or Credit Card"
                    description="Card checkout is handled directly by Paystack"
                    onClick={(value) => {
                      setError("");
                      setPaymentMethod(value);
                    }}
                  />
                </div>

                {paymentMethod === "mobile-money" ? (
                  <div className="payment-card">
                    <div className="payment-grid">
                      <label className="payment-field">
                        <span>Mobile Money Network <em aria-hidden="true">*</em></span>
                        <select value={mobileNetwork} onChange={(event) => setMobileNetwork(event.target.value)}>
                          {MOBILE_NETWORKS.map((network) => (
                            <option key={network.value} value={network.value}>
                              {network.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="payment-field">
                        <span>Mobile Money Number <em aria-hidden="true">*</em></span>
                        <input
                          id="payment-mobileNumber"
                          type="tel"
                          value={mobileNumber}
                          onChange={(event) => {
                            setMobileNumber(event.target.value);
                            setFieldErrors((current) => ({ ...current, mobileNumber: "" }));
                          }}
                          aria-invalid={Boolean(fieldErrors.mobileNumber)}
                          aria-describedby={fieldErrors.mobileNumber ? "payment-mobileNumber-error" : undefined}
                          placeholder="024 XXX XXXX"
                          autoComplete="tel"
                        />
                        {fieldErrors.mobileNumber ? <small id="payment-mobileNumber-error" className="payment-field__error">{fieldErrors.mobileNumber}</small> : null}
                      </label>
                    </div>

                    <p className="payment-card__note">
                      Paystack will send the authorization prompt to this number during checkout.
                    </p>
                  </div>
                ) : (
                  <div className="payment-card">
                    <p className="payment-card__note">
                      Card details are collected securely by Paystack after you click Pay.
                    </p>
                  </div>
                )}

                <label className="payment-check">
                  <input
                    id="payment-agreeToTerms"
                    type="checkbox"
                    checked={agreeToTerms}
                    onChange={(event) => {
                      setAgreeToTerms(event.target.checked);
                      setFieldErrors((current) => ({ ...current, agreeToTerms: "" }));
                    }}
                    aria-invalid={Boolean(fieldErrors.agreeToTerms)}
                    aria-describedby={fieldErrors.agreeToTerms ? "payment-agreeToTerms-error" : undefined}
                  />
                  <span>{isShippingBalancePayment ? "I confirm the selected shipping payment amount." : "I confirm that my order details and delivery address are correct."} <em aria-hidden="true">*</em></span>
                </label>
                {fieldErrors.agreeToTerms ? <p id="payment-agreeToTerms-error" className="payment-field__error">{fieldErrors.agreeToTerms}</p> : null}

                {error ? <p className="payment-error" role="alert">{error}</p> : null}

                <button type="submit" className="payment-submit" disabled={!canSubmit}>
                  {isSubmitting || processing ? "Processing Payment" : `Pay ${summaryAmount} Securely`}
                </button>
                <Link className="payment-inline-support" to="/contact">Need help? Contact support</Link>
              </form>
            </section>
            </section>
          </div>

          {false ? (
            <aside className="payment-summary payment-summary--topup">
              <div className="payment-summary__header">
                <p>Shipping balance</p>
                <strong>{paymentIntent?.productName || targetOrder?.orderNumber || "Top-up"}</strong>
              </div>

              <div className="payment-summary__rows">
                <div className="payment-summary__row">
                  <span>Order Number</span>
                  <strong>{targetOrder?.orderNumber ?? paymentIntent?.orderNumber ?? "Pending"}</strong>
                </div>
                <div className="payment-summary__row">
                  <span>Remaining Balance</span>
                  <strong>{formatGhanaCedis(summaryTotal)}</strong>
                </div>
              </div>

              <div className="payment-summary__address">
                <p>Why you’re paying</p>
                <div>
                  <strong>Shipping fee updated</strong>
                  <span>
                    {paymentIntent?.productName
                      ? `The shipping fee for ${paymentIntent.productName} changed after your order was placed.`
                      : "Your order needs a shipping fee top-up before delivery can continue."}
                  </span>
                </div>
              </div>

              <p className="payment-summary__note">
                Tap Pay to settle only the remaining shipping balance.
              </p>
            </aside>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function PaymentStatusPage({
  variant = "pending",
  cartItems = [],
  orders = [],
  ordersLoading = false,
  ordersError = "",
  authUser = null,
  authReady = false,
  onUpdateOrder = () => {},
  onClearCart = () => {},
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useMemo(() => loadPaymentSession(authUser?.id), [authUser?.id, location.pathname, location.search]);
  const query = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const reference = clean(query.get("reference") ?? query.get("trxref") ?? session?.paymentReference);
  const callbackPurpose = clean(query.get("purpose") ?? query.get("paymentPurpose")).toLowerCase();
  const callbackPaymentToken = clean(query.get("token") ?? query.get("paymentToken"));
  const paymentPurpose = callbackPurpose === "shipping-balance" || callbackPurpose === "order-balance"
    ? callbackPurpose
    : session?.paymentPurpose ?? "order";
  const checkoutOwnerKey =
    clean(session?.ownerUserId) ||
    clean(authUser?.id) ||
    clean(location.state?.guestCheckoutEmail) ||
    clean(location.state?.guestCheckoutOwnerKey);

  const activeOrder = useMemo(
    () =>
      orders.find((order) => order.id === session?.orderId) ??
      orders.find((order) => order.orderNumber === session?.orderNumber) ??
      orders.find((order) => clean(order.paymentReference).toLowerCase() === reference.toLowerCase()) ??
      null,
    [orders, reference, session?.orderId, session?.orderNumber],
  );

  const [resolvedVariant, setResolvedVariant] = useState(variant === "failed" && !reference ? "failed" : "pending");
  const [verificationState, setVerificationState] = useState("idle");
  const [verificationError, setVerificationError] = useState("");
  const [guestCredentials, setGuestCredentials] = useState(null);
  const [guestMessage, setGuestMessage] = useState("");
  const [accountSetupPending,setAccountSetupPending] = useState(false);
  const [receiptRecord, setReceiptRecord] = useState(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const [verifiedOrderStatus, setVerifiedOrderStatus] = useState("");
  const [verifiedAmount, setVerifiedAmount] = useState(null);
  const [shippingReceiptToken, setShippingReceiptToken] = useState(() => clean(session?.shippingReceiptToken));
  const [renewedGuestAccessToken,setRenewedGuestAccessToken] = useState("");

  const amount = receiptRecord?.amountPaid ?? verifiedAmount ?? session?.amount
    ?? (paymentPurpose === "shipping-balance"
      ? session?.shippingBalanceDue ?? activeOrder?.shippingTotal ?? 0
      : activeOrder?.total ?? session?.amount ?? session?.totals?.totalPrice ?? 0);
  const orderNumber = receiptRecord?.orderNumber ?? activeOrder?.orderNumber ?? session?.orderNumber ?? "ORD-PENDING";
  const paymentReference = reference || session?.paymentReference || receiptRecord?.paymentReference || "PAY-PENDING";
  const methodLabel = receiptRecord?.paymentNetwork
    ? getMobileNetworkLabel(receiptRecord.paymentNetwork)
    : getPaymentMethodLabel(receiptRecord?.paymentMethod ?? session?.paymentMethod ?? "mobile-money");
  const statusLabel =
    resolvedVariant === "success"
      ? paymentPurpose === "shipping-balance"
        ? "Shipping balance paid"
        : "Successful"
      : resolvedVariant === "failed"
        ? "Unsuccessful"
        : "Pending";

  useEffect(() => {
    return undefined;
  }, []);

  useEffect(() => {
    const guestAccessToken = paymentPurpose === "shipping-balance" ? "" : clean(renewedGuestAccessToken || session?.guestAccessToken);
    const activeShippingReceiptToken = paymentPurpose === "shipping-balance"
      ? clean(shippingReceiptToken || session?.shippingReceiptToken)
      : "";
    if (!authReady || !reference || (!authUser?.id && !guestAccessToken && !activeShippingReceiptToken && verificationState !== "success")) {
      setReceiptRecord(null);
      setReceiptError("");
      setReceiptLoading(false);
      return undefined;
    }

    let isMounted = true;
    setReceiptLoading(true);
    setReceiptError("");

    const loadReceipt = async () => {
      const result = await loadPaymentReceipt(reference, {
        authUser,
        guestAccessToken,
        shippingReceiptToken: activeShippingReceiptToken,
      });

      if (!isMounted) {
        return;
      }

      if (result.ok) {
        setReceiptError("");
        setReceiptRecord(result.receipt ?? null);
      } else {
        setReceiptRecord(null);
        setReceiptError(result.message || "Unable to load the receipt right now.");
      }

      setReceiptLoading(false);
    };

    void loadReceipt();

    return () => {
      isMounted = false;
    };
  }, [authReady, authUser?.id, paymentPurpose, reference, callbackPaymentToken, session?.guestAccessToken, renewedGuestAccessToken, session?.shippingPaymentToken, session?.shippingReceiptToken, shippingReceiptToken, verificationState]);

  async function verifyPayment() {
    if (!reference) {
      setVerificationError("No payment reference was found for this checkout.");
      return;
    }

    const tokenResult = authUser ? await getAccessToken() : { ok: true, accessToken: "" };

    if (!tokenResult.ok) {
      setVerificationError(tokenResult.message);
      return;
    }

    try {
      setVerificationError("");
      setVerificationState("loading");
      const options = {
        accessToken: tokenResult.accessToken,
        guestAccessToken: renewedGuestAccessToken || session?.guestAccessToken,
        paymentReminderToken: callbackPaymentToken || session?.paymentReminderToken,
        shippingPaymentToken: paymentPurpose === "shipping-balance"
          ? callbackPaymentToken || session?.shippingPaymentToken
          : "",
      };
      let result;
      try {
        result = await verifyPaystackTransaction(reference,options);
      } catch (error) {
        if (error.status !== 401 || !session?.guestCheckout || !session?.guestAttemptStorageKey) throw error;
        const resumed = await resumeGuestCheckout(reference,session.guestAttemptStorageKey);
        options.guestAccessToken = clean(resumed.guestCheckout?.accessToken);
        setRenewedGuestAccessToken(options.guestAccessToken);
        if (session?.paymentReference === reference) {
          savePaymentSession({...session,guestAccessToken:options.guestAccessToken},checkoutOwnerKey);
        }
        result = await verifyPaystackTransaction(reference,options);
      }
      const paystackData = result?.data ?? {};
      const normalizedStatus = clean(paystackData.status).toLowerCase();
      const serverOrder = result?.order ?? null;
      const serverPayment = result?.payment ?? null;
      const guestAccountCreated = Boolean(result?.accountCreated);
      const existingGuestAccount = Boolean(result?.existingAccount);
      const guestEmailFromServer = clean(result?.email || serverOrder?.customerEmail || activeOrder?.customerEmail || session?.customerEmail);
      const guestInstructions = clean(result?.instructions || result?.guestMessage || "");
      setAccountSetupPending(Boolean(result?.accountSetupPending || result?.confirmationQueued === false));

      if (serverOrder && typeof onUpdateOrder === "function") {
        onUpdateOrder(serverOrder.id, serverOrder);
      }
      if (serverOrder?.status) {
        setVerifiedOrderStatus(serverOrder.status);
      }

      if (normalizedStatus === "success") {
        if (serverPayment?.amount_minor != null || serverPayment?.amount != null) setVerifiedAmount(getPaymentAmountCedis(serverPayment));
        else if (paystackData.amount != null && Number.isFinite(Number(paystackData.amount))) setVerifiedAmount(Number(paystackData.amount)/100);
        if (paymentPurpose === "order" && session?.paymentReference === reference && session?.status !== "successful") {
          if (session?.guestCheckout) {
            try {
              await onClearCart({ purchasedRows: session.cartRows ?? [], guestCheckout: true, reference });
              clearGuestCheckoutAttempt(session.guestAttemptStorageKey);
            } catch (error) { console.warn("Local guest cart cleanup deferred:",error?.message); }
          }
          // Signed-in checkout already persists and removes its selected cart rows atomically.
          clearCheckoutDraft(checkoutOwnerKey);
        }

        if (guestAccountCreated || existingGuestAccount) {
          setGuestCredentials({
            email: guestEmailFromServer,
            name: clean(serverOrder?.customerName || activeOrder?.customerName || session?.customerName || ""),
          });
          if (guestAccountCreated) {
            setGuestMessage("Check your email for a secure password setup link, then sign in to track your order.");
          } else if (!guestAccountCreated) {
            setGuestMessage(
              guestInstructions || "An account already exists for this email. Sign in or use Forgot Password to track your order.",
            );
          }
        } else {
          setGuestCredentials(null);
          setGuestMessage(guestInstructions || result?.guestMessage || "");
        }

        savePaymentSession(
          {
            ...(session ?? {}),
            guestAccessToken: options.guestAccessToken,
            orderId: serverOrder?.id ?? activeOrder?.id ?? session?.orderId,
            orderNumber: serverOrder?.orderNumber ?? activeOrder?.orderNumber ?? session?.orderNumber,
            paymentReference: paymentReference || serverPayment?.paymentReference || session?.paymentReference,
            status: "successful",
            paymentGatewayStatus: normalizedStatus,
            shippingReceiptToken: paymentPurpose === "shipping-balance"
              ? clean(result?.shippingReceiptToken || session?.shippingReceiptToken)
              : "",
            orderStatus: serverOrder?.status ?? activeOrder?.status ?? session?.orderStatus ?? "",
            updatedAt: new Date().toISOString(),
          },
          checkoutOwnerKey,
        );
        if (paymentPurpose === "shipping-balance" && result?.shippingReceiptToken) {
          setShippingReceiptToken(clean(result.shippingReceiptToken));
        }

        setReceiptError("");
        if (serverPayment && !receiptRecord) {
          setReceiptRecord({
            id: serverPayment.id ?? "",
            orderId: serverPayment.order_id ?? "",
            orderNumber: serverOrder?.orderNumber ?? serverPayment.order_number ?? activeOrder?.orderNumber ?? session?.orderNumber ?? "",
            paymentReference: serverPayment.provider_reference ?? paymentReference,
            paymentMethod: serverPayment.payment_method ?? session?.paymentMethod ?? "mobile-money",
            paymentNetwork: serverPayment.payment_network ?? session?.paymentNetwork ?? "",
            paymentPhoneNumber: serverPayment.payment_phone_number ?? session?.paymentPhoneNumber ?? "",
            paymentStatus: serverPayment.status ?? "successful",
            amountPaid: serverPayment
              ? getPaymentAmountCedis(serverPayment)
              : (paymentPurpose === "shipping-balance"
                ? Number(session?.shippingBalanceDue) || Number(activeOrder?.shippingTotal) || 0
                : Number(session?.amount) || 0),
            currency: serverPayment.currency ?? "GHS",
            itemCount: Array.isArray(serverOrder?.items)
              ? serverOrder.items.length
              : Array.isArray(session?.cartRows)
                ? session.cartRows.length
                : 0,
            orderStatus: serverOrder?.status ?? activeOrder?.status ?? "processing",
            createdAt: serverPayment.created_at ?? new Date().toISOString(),
            updatedAt: serverPayment.updated_at ?? new Date().toISOString(),
            paidAt: serverPayment.paid_at ?? new Date().toISOString(),
          });
        }

        setResolvedVariant("success");
        setVerificationState("success");
        return;
      }

      if (PAYSTACK_PENDING_STATUSES.has(normalizedStatus) || !["failed","abandoned","reversed","cancelled","canceled"].includes(normalizedStatus)) {
        savePaymentSession(
          {
            ...(session ?? {}),
            guestAccessToken: options.guestAccessToken,
            orderId: serverOrder?.id ?? activeOrder?.id ?? session?.orderId,
            orderNumber: serverOrder?.orderNumber ?? activeOrder?.orderNumber ?? session?.orderNumber,
            paymentReference: paymentReference || serverPayment?.paymentReference || session?.paymentReference,
            status: "pending",
            paymentGatewayStatus: normalizedStatus || "pending",
            updatedAt: new Date().toISOString(),
          },
          checkoutOwnerKey,
        );
        setGuestMessage("");
        setResolvedVariant("pending");
        setVerificationState("pending");
        return;
      }

      savePaymentSession(
        {
          ...(session ?? {}),
            guestAccessToken: options.guestAccessToken,
          orderId: serverOrder?.id ?? activeOrder?.id ?? session?.orderId,
            orderNumber: serverOrder?.orderNumber ?? activeOrder?.orderNumber ?? session?.orderNumber,
            paymentReference: paymentReference || serverPayment?.paymentReference || session?.paymentReference,
            status: "failed",
            paymentGatewayStatus: normalizedStatus || "failed",
            updatedAt: new Date().toISOString(),
          },
          checkoutOwnerKey,
        );

      setGuestCredentials(null);
      setGuestMessage("");
      setResolvedVariant("failed");
      setVerificationState("failed");
    } catch (error) {
      setVerificationError(error instanceof Error ? error.message : "We could not verify this payment right now.");
      if (error?.paymentVerified === true && error?.orderSynchronization === "pending") {
        setResolvedVariant("pending");
        setVerificationState("sync_pending");
      } else {
        setVerificationState("error");
      }
    }
  }

  function removePaymentTokenFromUrl() {
    if (typeof window === "undefined" || !callbackPaymentToken) {
      return;
    }

    const sanitizedUrl = new URL(window.location.href);
    sanitizedUrl.searchParams.delete("token");
    sanitizedUrl.searchParams.delete("paymentToken");
    window.history.replaceState(
      window.history.state,
      document.title,
      `${sanitizedUrl.pathname}${sanitizedUrl.search}${sanitizedUrl.hash}`,
    );
  }

  useEffect(() => {
    if (!authReady || !reference) {
      return undefined;
    }

    if (verificationState !== "idle") {
      return undefined;
    }

    // Keep the signed token in memory for this verification only, not in the
    // address bar, browser history, referrers, or subsequent session state.
    removePaymentTokenFromUrl();
    void verifyPayment();
    return undefined;
  }, [authReady, reference, session?.guestAccessToken, variant, verificationState]);

  if (ordersLoading) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <PaymentProcessing
            title="Loading orders"
            message="We are fetching your order history from Supabase before showing payment status."
          />
        </div>
      </main>
    );
  }

  if (ordersError) {
    return (
      <main className="payment-page">
        <div className="payment-shell">
          <section className="shipping-empty">
            <h1>Unable to load payment records right now.</h1>
            <p>{ordersError}</p>
          </section>
        </div>
      </main>
    );
  }

  const displayVariant = resolvedVariant;
  const orderStatus = receiptRecord?.orderStatus || verifiedOrderStatus || activeOrder?.status || session?.orderStatus;
  const canShowOrderDetails = verificationState === "success" || Boolean(authUser?.id && activeOrder);
  const heading =
    verificationState === "sync_pending" ? "Payment received. Finalizing your order." : displayVariant === "success"
      ? paymentPurpose === "shipping-balance"
        ? "Your shipping payment has been received."
        : "Thank you. Your order has been received."
      : displayVariant === "failed"
        ? "We could not complete your payment."
        : paymentPurpose === "shipping-balance"
          ? "We are waiting for confirmation of your shipping fee payment."
          : "We are waiting for confirmation from your payment provider.";

  const message =
    verificationState === "sync_pending"
      ? "Your payment was verified, but we are still synchronizing the order. No additional payment is required. Use Check Payment Status to safely retry the synchronization."
      : displayVariant === "success"
      ? paymentPurpose === "shipping-balance"
        ? "Your payment has been verified and your remaining shipping balance has been updated."
        : "Your payment is confirmed and your order has been received."
      : displayVariant === "failed"
        ? "No confirmed payment has been recorded for this order."
        : paymentPurpose === "shipping-balance"
          ? "Please do not pay the balance again while the first transaction is still pending."
          : "Please do not charge the order again while the first transaction is still pending.";

  const handleViewOrder = () => {
    if (paymentPurpose === "shipping-balance" && !authUser?.id && callbackPaymentToken && (activeOrder?.id || session?.orderId)) {
      const orderId = activeOrder?.id || session?.orderId;
      const params = new URLSearchParams({
        purpose: "shipping-balance",
        orderId,
        token: callbackPaymentToken,
      });
      navigate(`/payment?${params.toString()}`);
      return;
    }

    if (!authUser?.id) {
      handleGuestNext();
      return;
    }

    navigate(paymentPurpose === "shipping-balance" ? "/profile/shipments" : "/profile/orders");
  };

  const handleReceipt = async () => {
    if (!paymentReference || typeof window === "undefined") return;

    try {
          const activeShippingReceiptToken = paymentPurpose === "shipping-balance"
            ? clean(shippingReceiptToken || session?.shippingReceiptToken)
        : "";
      const tokenResult = authUser?.id ? await getAccessToken() : { ok: true, accessToken: "" };
          if (!tokenResult.ok && !(renewedGuestAccessToken || session?.guestAccessToken) && !activeShippingReceiptToken) {
        throw new Error("Please sign in again to download your receipt.");
      }
      const accessToken = tokenResult.accessToken;
      const response = await fetch(`/api/receipts/${encodeURIComponent(paymentReference)}/pdf`, {
        headers: {
          Accept: "application/pdf",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          ...(paymentPurpose !== "shipping-balance" && (renewedGuestAccessToken || session?.guestAccessToken)
            ? { "X-Guest-Checkout-Token": renewedGuestAccessToken || session.guestAccessToken }
            : {}),
          ...(activeShippingReceiptToken
            ? { "X-Shipping-Receipt-Token": activeShippingReceiptToken }
            : {}),
        },
      });

      if (!response.ok) throw new Error("Unable to download the receipt right now.");
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${orderNumber || "receipt"}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setVerificationError(error instanceof Error ? error.message : "Unable to download the receipt right now.");
    }
  };

  const handleContinue = () => {
    navigate("/products");
  };

  const handleGuestNext = () => {
    const guestEmail = clean(
      guestCredentials?.email ||
        session?.customerEmail ||
        activeOrder?.customerEmail ||
        "",
    );
    const guestName = clean(
      guestCredentials?.name ||
        session?.customerName ||
        activeOrder?.customerName ||
        "",
    );

    if (!guestCredentials) {
      navigate("/register/login", {
        state: {
          guestCheckoutEmail: guestEmail,
          guestCheckoutName: guestName,
        },
      });
      return;
    }

    navigate("/register/login", {
      state: {
        guestCheckoutEmail: guestEmail,
        guestCheckoutName: guestName,
      },
    });
  };

  const handleRetry = () => {
    if (reference && verificationState !== "failed") {
      void verifyPayment();
      return;
    }
    // A verified failed attempt may be retried with its existing authorization;
    // never rotate an unresolved guest reference.
    if (session?.guestCheckout && session?.paystackAuthorizationUrl) {
      window.location.assign(session.paystackAuthorizationUrl);
      return;
    }
    if (session?.guestCheckout && reference) {
      void verifyPayment();
      return;
    }
    clearPaymentSession(checkoutOwnerKey);
    navigate("/payment", { replace: true });
  };

  return (
    <main className="payment-status-page">
      <div className={`payment-status-card payment-status-card--${displayVariant}`}>
        <div className="payment-status-card__icon" aria-hidden="true">
          <StatusIcon variant={displayVariant} />
        </div>

        <p className="payment-status-card__eyebrow" role="status">
          {verificationState === "sync_pending" ? "Payment verified" : displayVariant === "success"
            ? "Payment Successful"
            : displayVariant === "failed"
              ? "Payment Unsuccessful"
              : "Payment Pending"}
        </p>

        <h1>{heading}</h1>

        {verificationState === "loading" ? (
          <PaymentProcessing
            title="Processing Payment"
            message="Please do not close or refresh this page while we confirm your transaction."
            amount={amount}
          />
        ) : null}

        <p className="payment-status-card__message">{message}</p>

        {receiptLoading && !receiptRecord ? (
          <PaymentProcessing
            title="Loading receipt"
            message="We are loading your payment record from Supabase."
            amount={amount}
          />
        ) : null}

        {receiptError ? <p className="payment-error">{receiptError}</p> : null}

        {canShowOrderDetails ? <div className="payment-status-card__summary">
          <div>
            <span>Order Number</span>
            <strong>{orderNumber}</strong>
          </div>
          <div>
            <span>Payment Reference</span>
            <strong>{paymentReference}</strong>
          </div>
          <div>
            <span>{displayVariant === "success" ? "Amount paid" : "Payment amount"}</span>
            <strong>{formatGhanaCedis(amount)}</strong>
          </div>
          <div>
            <span>Payment Method</span>
            <strong>{methodLabel}</strong>
          </div>
          <div>
            <span>Payment Status</span>
            <strong>{statusLabel}</strong>
          </div>
          <div>
            <span>Order Status</span>
            <strong>{orderStatus ? getOrderStatusLabel(orderStatus) : "Awaiting confirmation"}</strong>
          </div>
        </div> : null}

        {verificationError && verificationState !== "sync_pending" ? <p className="payment-error" role="alert">{verificationError}</p> : null}


        {displayVariant === "success" && accountSetupPending ? (
          <button type="button" className="payment-button payment-button--ghost" onClick={verifyPayment} disabled={verificationState === "loading"}>Retry account and email setup</button>
        ) : null}

        {displayVariant === "success" && !authUser?.id && (guestCredentials || guestMessage || session?.guestCheckout) ? (
          <section className="payment-guest-card" aria-label="Guest account access">
            <p className="payment-guest-card__eyebrow">Account access</p>
            <h2>Track your order</h2>
            {(guestCredentials?.email || session?.customerEmail) && <div className="payment-guest-card__grid">
              <div><span>Email address</span><strong>{guestCredentials?.email || session?.customerEmail}</strong></div>
            </div>}
            <p className="payment-guest-card__note">{accountSetupPending
              ? "Your payment is confirmed. Account and email setup is still in progress."
              : guestMessage || "Check your inbox for account setup instructions, or sign in with your existing account."}</p>
            <div className="payment-guest-card__actions">
              <button type="button" className="payment-button payment-button--primary" onClick={handleGuestNext}>Sign in to track order</button>
              <Link to="/register/forgot-password" state={{guestCheckoutEmail:guestCredentials?.email || session?.customerEmail}} className="payment-button payment-button--ghost">Reset password</Link>
            </div>
          </section>
        ) : null}

        {displayVariant === "pending" ? (
          <div className="payment-status-card__actions">
            <button type="button" className="payment-button payment-button--primary" onClick={verifyPayment} disabled={verificationState === "loading"}>
              Check Payment Status
            </button>
            {authUser?.id && activeOrder && <button type="button" className="payment-button payment-button--ghost" onClick={handleViewOrder}>
              View Order
            </button>}
          </div>
        ) : null}

        {displayVariant === "success" ? (
          <div className="payment-status-card__actions">
            {(authUser?.id || !(guestCredentials || guestMessage || session?.guestCheckout)) && <button type="button" className="payment-button payment-button--primary" onClick={handleViewOrder}>
              View Order
            </button>}
            <button type="button" className="payment-button payment-button--ghost" onClick={handleReceipt}>
              Download Receipt
            </button>
            <button type="button" className="payment-button payment-button--ghost" onClick={handleContinue}>
              Continue Shopping
            </button>
          </div>
        ) : null}

        {displayVariant === "failed" ? (
          <div className="payment-status-card__actions">
            <button type="button" className="payment-button payment-button--primary" onClick={handleRetry}>
              {session?.guestCheckout ? "Resume existing payment" : "Try Again"}
            </button>
            {!session?.guestCheckout ? <button type="button" className="payment-button payment-button--ghost" onClick={handleRetry}>
              Choose Another Method
            </button> : null}
            <Link to="/contact" className="payment-button payment-button--ghost">
              Contact Support
            </Link>
          </div>
        ) : null}
        {displayVariant !== "failed" && <Link className="payment-inline-support" to="/contact">Need help? Contact support</Link>}
      </div>
    </main>
  );
}

export default PaymentCheckout;
export { PaymentStatusPage };
