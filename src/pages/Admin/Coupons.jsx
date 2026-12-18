import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { blankCoupon, couponToDraft, normalizeCoupon, generateCouponCode, couponExample, requiredCouponErrors } from "./couponRules";
import "./coupons.css";

const money = (minor) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(minor / 100);
const discountLabel = (row) => row.discount_type === "percentage" ? row.discount_value / 100 + "%" : money(row.discount_value);
const dateLabel = (value) => value ? new Intl.DateTimeFormat("en-GH", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra" }).format(new Date(value)) : "No limit";

async function fetchCoupons() {
  const {data,error} = await supabase.rpc("admin_list_coupons");
  if (error) throw error;
  const usage = await supabase.rpc("admin_coupon_usage");
  if (usage.error) throw usage.error;
  return (Array.isArray(data) ? data : []).map(row=>({...row,usage:usage.data?.[row.id] || {redeemed:0,reserved:0}}));
}

export default function Coupons() {
  const [draft, setDraft] = useState(blankCoupon);
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showRequiredErrors, setShowRequiredErrors] = useState(false);
  const [listError, setListError] = useState("");
  const [message, setMessage] = useState("");
  const [sampleTotal, setSampleTotal] = useState("100");
  const lock = useRef(false);
  const editor = useRef(null);
  const update = (key, value) => setDraft(d => ({...d, [key]:value}));
  const requiredErrors = showRequiredErrors ? requiredCouponErrors(draft) : {};
  const invalidProps = (key, id) => ({
    "aria-invalid": Boolean(requiredErrors[key]),
    "aria-describedby": requiredErrors[key] ? id + "-error" : undefined,
  });
  const fieldError = (key, id) => requiredErrors[key] && (
    <span className="coupon-field-error" id={id + "-error"}>{requiredErrors[key]}</span>
  );

  async function load() {
    setLoading(true); setListError("");
    try {
      setRows(await fetchCoupons());
    } catch (e) { setListError(e.message || "Unable to load coupons."); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    let active = true;
    fetchCoupons().then(data => { if (active) setRows(data); })
      .catch(e => { if (active) setListError(e.message || "Unable to load coupons."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function start(row) {
    setDraft(row ? couponToDraft(row) : blankCoupon());
    setError(""); setMessage(""); setShowRequiredErrors(false);
    editor.current?.scrollIntoView({behavior:"smooth",block:"start"});
  }

  async function save(event) {
    event.preventDefault();
    if (lock.current) return;
    setError(""); setMessage("");
    const missing = requiredCouponErrors(draft);
    if (Object.keys(missing).length) {
      setShowRequiredErrors(true);
      const fieldIds = {name:"coupon-name",code:"coupon-code",discountType:"coupon-type",discount:"coupon-value"};
      editor.current?.querySelector("#" + fieldIds[Object.keys(missing)[0]])?.focus();
      return;
    }
    setShowRequiredErrors(false);
    let payload;
    try { payload = normalizeCoupon(draft); }
    catch (e) { setError(e.message); return; }
    lock.current = true; setBusy(true);
    try {
      const {data,error} = await supabase.rpc("admin_save_coupon",{p_coupon:payload});
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.id) throw new Error("Coupon save could not be confirmed.");
      setDraft(couponToDraft(row));
      setMessage("Coupon configuration saved.");
      await load();
    } catch (e) {
      setError(e.code === "23505" ? "This coupon code already exists. Choose a different code." : e.message || "Unable to save coupon.");
    } finally { lock.current = false; setBusy(false); }
  }

  async function copy(code) {
    try { await navigator.clipboard.writeText(code); setMessage("Coupon code copied."); }
    catch { setMessage("Select and copy the code from the list."); }
  }

  async function recoverSlots(row) {
    if (lock.current) return;
    lock.current=true;setBusy(true);setListError("");setMessage("");
    try {
      const {data}=await supabase.auth.getSession();
      const token=data?.session?.access_token;
      if (!token) throw new Error("Sign in as an administrator.");
      const response=await fetch("/api/admin/coupons/release-cancelled",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({couponId:row.id})});
      const result=await response.json();
      if(!response.ok || !result.ok) throw new Error(result.message || "Unable to reconcile reserved uses.");
      await load();
      setMessage(result.released+" slot(s) released. "+result.unresolved+" unresolved cancelled checkout(s)."+(result.remaining?" Run again to check remaining reservations.":""));
    } catch(e) {setListError(e.message);}
    finally {lock.current=false;setBusy(false);}
  }

  let example = null;
  try { example = couponExample(normalizeCoupon(draft), Math.round(Number(sampleTotal) * 100)); } catch { /* incomplete draft */ }
  const filtered = rows.filter(r => (r.code + " " + r.name).toLowerCase().includes(search.trim().toLowerCase()));

  return <main className="coupon-admin">
    <header className="coupon-heading">
      <div><h1>Coupons</h1><p>Create and manage promotional discounts for Nexus orders.</p></div>
      <button className="coupon-primary" type="button" disabled={busy} onClick={() => start(null)}>+ New coupon</button>
    </header>
    <div className="coupon-info" role="status">Coupons reduce product subtotals only. Shipping fees are not discounted. Pending payment reservations count towards availability until safely resolved.</div>
    <div className="coupon-stats">
      <div><span>Total coupons</span><strong>{rows.length}</strong></div>
      <div><span>Enabled coupons</span><strong>{rows.filter(r => r.enabled).length}</strong></div>
      <div><span>Disabled / draft</span><strong>{rows.filter(r => !r.enabled).length}</strong></div>
    </div>
    <div className="coupon-workspace">
      <form ref={editor} className="coupon-panel coupon-form" onSubmit={save} noValidate>
        <h2>{draft.id ? "Edit coupon" : "Create coupon"}</h2>
        <p className="coupon-required-note"><span className="coupon-required-mark" aria-hidden="true">*</span> Required fields</p>
        <fieldset disabled={busy}>
          <div className="coupon-field">
            <label htmlFor="coupon-name">Campaign name <span className="coupon-required-mark" aria-hidden="true">*</span></label>
            <input id="coupon-name" maxLength={100} required {...invalidProps("name","coupon-name")} value={draft.name} onChange={e=>update("name",e.target.value)} placeholder="December promotion"/>
            {fieldError("name","coupon-name")}
          </div>
          <div className="coupon-field">
            <label htmlFor="coupon-code">Coupon code <span className="coupon-required-mark" aria-hidden="true">*</span></label>
            <div className="coupon-code-row"><input id="coupon-code" required {...invalidProps("code","coupon-code")} maxLength={32} value={draft.code} onChange={e=>update("code",e.target.value.toUpperCase())} placeholder="NEXUS20"/><button type="button" onClick={()=>update("code",generateCouponCode())}>Generate</button></div>
            {fieldError("code","coupon-code")}
          </div>
          <div className="coupon-fields">
            <div className="coupon-field">
              <label htmlFor="coupon-type">Discount type <span className="coupon-required-mark" aria-hidden="true">*</span></label>
              <select id="coupon-type" required {...invalidProps("discountType","coupon-type")} value={draft.discountType} onChange={e=>update("discountType",e.target.value)}><option value="percentage">Percentage</option><option value="fixed">Fixed amount (GHS)</option></select>
              {fieldError("discountType","coupon-type")}
            </div>
            <div className="coupon-field">
              <label htmlFor="coupon-value">{draft.discountType==="percentage"?"Percentage (%)":"Amount (GHS)"} <span className="coupon-required-mark" aria-hidden="true">*</span></label>
              <input id="coupon-value" required {...invalidProps("discount","coupon-value")} inputMode="decimal" value={draft.discount} onChange={e=>update("discount",e.target.value)}/>
              {fieldError("discount","coupon-value")}
            </div>
            <div className="coupon-field"><label htmlFor="coupon-min">Minimum product subtotal (GHS)</label><input id="coupon-min" inputMode="decimal" value={draft.minimumTotal} onChange={e=>update("minimumTotal",e.target.value)} placeholder="No minimum"/></div>
            <div className="coupon-field"><label htmlFor="coupon-max">Maximum discount (GHS)</label><input id="coupon-max" inputMode="decimal" value={draft.maximumDiscount} onChange={e=>update("maximumDiscount",e.target.value)} placeholder="No cap"/></div>
            <div className="coupon-field"><label htmlFor="coupon-uses">Total usage limit</label><input id="coupon-uses" inputMode="numeric" value={draft.maxUses} onChange={e=>update("maxUses",e.target.value)} placeholder="Unlimited"/><small>Example: 5 orders across all customers.</small></div>
            <div className="coupon-field"><label htmlFor="coupon-customer">Uses per customer</label><input id="coupon-customer" inputMode="numeric" value={draft.maxUsesPerCustomer} onChange={e=>update("maxUsesPerCustomer",e.target.value)} placeholder="Unlimited"/><small>Count by verified email, including guests.</small></div>
            <div className="coupon-field"><label htmlFor="coupon-start">Starts (Ghana time)</label><input id="coupon-start" type="datetime-local" value={draft.startsAt} onChange={e=>update("startsAt",e.target.value)}/></div>
            <div className="coupon-field"><label htmlFor="coupon-end">Expires (Ghana time)</label><input id="coupon-end" type="datetime-local" value={draft.endsAt} onChange={e=>update("endsAt",e.target.value)}/></div>
          </div>
          <label className="coupon-check"><input type="checkbox" checked={draft.enabled} onChange={e=>update("enabled",e.target.checked)}/> Enable coupon at checkout</label>
          {Object.keys(requiredErrors).length > 0 && <p className="coupon-error" role="alert">Complete the highlighted required fields before saving.</p>}
          {error && <p className="coupon-error" role="alert">{error}</p>}
          <button type="submit" className="coupon-primary">{busy?"Saving…":draft.id?"Save changes":"Create coupon"}</button>
        </fieldset>
      </form>
      <section className="coupon-panel coupon-example">
        <h2>Discount preview</h2>
        <p>Product subtotal before shipping and order credits.</p>
        <div className="coupon-field"><label htmlFor="coupon-example-total">Example product subtotal (GHS)</label><input id="coupon-example-total" inputMode="decimal" value={sampleTotal} onChange={e=>setSampleTotal(e.target.value)}/></div>
        <dl><div><dt>Product subtotal</dt><dd>{Number.isFinite(Number(sampleTotal)) && Number(sampleTotal)>=0 ? money(Math.round(Number(sampleTotal)*100)) : "—"}</dd></div><div><dt>Coupon discount</dt><dd>{example ? "−"+money(example.discountMinor) : "—"}</dd></div><div className="coupon-example-total"><dt>Discounted subtotal</dt><dd>{example ? money(example.totalMinor) : "—"}</dd></div></dl>
        <small>Checkout checks verified email, remaining uses, eligibility and the minimum payable amount.</small>
      </section>
    </div>
    <section className="coupon-panel coupon-history">
      <div className="coupon-heading"><h2>Coupon history</h2><div className="coupon-toolbar"><input aria-label="Search coupons" placeholder="Search code or campaign" value={search} onChange={e=>setSearch(e.target.value)}/><button type="button" onClick={()=>void load()} disabled={loading}>Refresh</button></div></div>
      {message && <p role="status" className="coupon-success">{message}</p>}
      {listError && <p role="alert" className="coupon-error">{listError}</p>}
      {loading ? <p>Loading coupons…</p> : !listError && !filtered.length ? <p>No matching coupons.</p> : <div className="coupon-table-wrap"><table><thead><tr><th>Code / campaign</th><th>Discount</th><th>Total limit</th><th>Uses</th><th>Per customer</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filtered.map(row=><tr key={row.id}><td><strong>{row.code}</strong><small>{row.name}</small></td><td>{discountLabel(row)}</td><td>{row.max_uses ?? "Unlimited"}</td><td><strong>{row.usage.redeemed} redeemed</strong><small>{row.usage.reserved} reserved</small></td><td>{row.max_uses_per_customer ?? "Unlimited"}</td><td>{dateLabel(row.ends_at)}</td><td><span className={row.enabled?"coupon-tag enabled":"coupon-tag"}>{row.enabled?"Enabled":"Draft / disabled"}</span></td><td><div className="coupon-actions"><button type="button" disabled={busy} onClick={()=>start(row)}>Edit</button><button type="button" onClick={()=>void copy(row.code)}>Copy</button>{row.usage.reserved>0 && <button type="button" disabled={busy} onClick={()=>void recoverSlots(row)}>Reconcile cancelled</button>}</div></td></tr>)}</tbody></table></div>}
    </section>
  </main>;
}
