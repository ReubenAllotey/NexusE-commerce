import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { documentMoney, normalizeManualDocument } from "../../lib/manualDocuments";
import { useProducts, resolveProductPrice } from "../Products/productData";
import { CUSTOM_ITEM, newDocumentItem, combinationLabel, resolveDocumentItem, prepareDocumentDraft } from "../../lib/manualDocumentCatalog";
import logo from "../../assets/images/nexusLogomain.png";
import "./manualDocuments.css";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const blank = () => ({ id: crypto.randomUUID(), kind: "invoice", issueDate: today(), dueDate: today(), customerName: "", email: "", phone: "", address: "", items: [newDocumentItem()], shipping: "0", discount: "0", paid: "0", paymentMethod: "", reference: "", notes: "Thank you for shopping with us." });
const asDraft = (row) => {
  const d = row.document;
  return { ...d, id: row.id, dueDate: d.dueDate || d.issueDate, shipping: String(d.shippingMinor / 100), discount: String(d.discountMinor / 100), paid: String(d.paidMinor / 100), items: d.items.map(i => ({ description: i.description, quantity: String(i.quantity), price: String(i.unitMinor / 100) })) };
};
const number = (row) => `${row.document.kind === "receipt" ? "REC" : "INV"}-${row.document.issueDate.slice(0, 4)}-${String(row.document_number).padStart(6, "0")}`;
async function request(path = "", options = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Sign in as an administrator.");
  const response = await fetch("/api/admin/manual-documents" + path, { ...options, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Unable to complete request.");
  return response;
}
function Preview({ d, reference }) {
  if (!d) return <div className="md-empty">Complete the required fields to see your document preview.</div>;
  return <article className="md-paper">
    <header className="md-paper-head"><img src={logo} alt="Nexus Import Hub"/><div><h2>{d.kind.toUpperCase()}</h2><strong>{reference}</strong><small>Issued: {d.issueDate}</small>{d.dueDate && <small>Due: {d.dueDate}</small>}<b className="md-status">{d.status}</b></div></header>
    <div className="md-parties"><div><b>FROM</b><strong>Nexus Import Hub</strong><span>Accra, Ghana</span></div><div><b>BILL TO</b><strong>{d.customerName}</strong>{[d.email,d.phone,d.address].filter(Boolean).map((v,i)=><span key={i}>{v}</span>)}</div></div>
    <div className="md-paper-table"><table><thead><tr><th>Description</th><th scope="col">Quantity</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>{d.items.map((item,i)=><tr key={i}><td>{item.description}</td><td>{item.quantity}</td><td>{documentMoney(item.unitMinor)}</td><td>{documentMoney(item.amountMinor)}</td></tr>)}</tbody></table></div>
    <div className="md-totals">{[["Subtotal",d.subtotalMinor],["Shipping",d.shippingMinor],["Discount",d.discountMinor],["Total",d.totalMinor],["Amount received",d.paidMinor],["Balance due",d.balanceMinor]].map(([label,v])=><div key={label} className={label === (d.kind === "receipt" ? "Amount received" : "Balance due") ? "md-highlight" : ""}><span>{label}</span><strong>{documentMoney(v)}</strong></div>)}</div>
    {d.paidMinor > 0 && <section className="md-note"><b>Manual payment recorded</b><p>{d.paymentMethod}{d.reference ? " · " + d.reference : ""}</p></section>}
    {d.notes && <section className="md-note"><b>Notes / payment instructions</b><p>{d.notes}</p></section>}
    <footer>Quality you can afford <small>Manual document · {d.kind === "invoice" ? "Not a payment receipt" : "Payment recorded by administrator"}</small></footer>
  </article>;
}
export default function ManualDocuments() {
  const [draft,setDraft] = useState(blank);
  const { products, loading: catalogLoading, error: catalogError, message: catalogMessage, refresh: refreshCatalog } = useProducts();
  const catalog = products.filter(p => !p.deleted && p.status === "active");
  const [records,setRecords] = useState([]);
  const [issued,setIssued] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [historyError,setHistoryError] = useState("");
  const [loaded,setLoaded] = useState(false);
  const lock = useRef(false);
  const shareLock = useRef(false);
  const [shareDocument,setShareDocument] = useState(null);
  const [shareBusy,setShareBusy] = useState(false);
  const [shareMessage,setShareMessage] = useState("");
  const update = (key,value)=>setDraft(d=>({...d,[key]:value}));
  const itemUpdate = (i,key,value)=>setDraft(d=>({...d,items:d.items.map((item,j)=>i===j?{...item,[key]:value}:item)}));
  const selectProduct = (i, productId) => setDraft(d => ({...d, items: d.items.map((item,j) => j === i ? {...newDocumentItem(), productId, quantity: item.quantity, shippingPerUnit: productId === CUSTOM_ITEM ? "0" : ""} : item)}));
  async function load() {
    try { const result = await (await request()).json(); setRecords(result.documents); setHistoryError(""); }
    catch(e){ setHistoryError(e.message); }
    finally { setLoaded(true); }
  }
  useEffect(()=>{ void load(); },[]);
  let preview = null, prepared = null, validationMessage = "";
  if (!issued) {
    try { prepared = prepareDocumentDraft(draft, catalog, resolveProductPrice); preview = normalizeManualDocument(prepared); }
    catch(e) { validationMessage = e.message; }
  }
  async function issue(event) {
    event.preventDefault();
    if (lock.current || issued) return;
    try { normalizeManualDocument(prepareDocumentDraft(draft, catalog, resolveProductPrice)); } catch(e) { setError(e.message); return; }
    if (!window.confirm(draft.kind === "receipt" ? "Confirm you actually received the stated payment. Issue this manual receipt?" : "Issue this invoice? The saved document cannot be edited.")) return;
    lock.current=true; setBusy(true); setError("");
    try { const result=await (await request("",{method:"POST",body:JSON.stringify(prepared)})).json(); setIssued(result.record); await load(); }
    catch(e){setError(e.message);}
    finally{lock.current=false;setBusy(false);}
  }
  async function pdf(row, print=false) {
    const tab = print ? window.open("about:blank","_blank") : null;
    if(print && !tab){setError("Allow popups to open the printable PDF.");return;}
    try {
      if(tab) tab.opener=null;
      const blob=await (await request(`/${row.id}/pdf`)).blob(); const url=URL.createObjectURL(blob);
      if(tab) tab.location.href=url;
      else { const a=document.createElement("a"); a.href=url; a.download=number(row)+".pdf"; a.click(); }
      setTimeout(()=>URL.revokeObjectURL(url),120000);
    }catch(e){tab?.close();setError(e.message);}
  }
  async function prepareShare(row) {
    if (shareLock.current) return;
    shareLock.current = true;
    setShareBusy(true);
    setShareMessage("");
    setShareDocument({ row, file: null });
    try {
      const blob = await (await request(`/${row.id}/pdf`)).blob();
      if (blob.type !== "application/pdf" || !blob.size) throw new Error("The PDF is unavailable.");
      setShareDocument({ row, file: new File([blob], number(row)+".pdf", {type:"application/pdf"}) });
    } catch(e) { setShareMessage(e.message); }
    finally { shareLock.current=false; setShareBusy(false); }
  }
  async function shareFile() {
    if (!shareDocument?.file || shareLock.current) return;
    shareLock.current=true; setShareBusy(true); setShareMessage("");
    try {
      await navigator.share({files:[shareDocument.file],title:number(shareDocument.row)});
      setShareMessage("Sharing panel completed. Confirm delivery in your messaging app.");
    } catch(e) {
      if(e.name!=="AbortError") setShareMessage("File sharing is unavailable. Download the PDF and attach it in WhatsApp or Telegram.");
    } finally { shareLock.current=false; setShareBusy(false); }
  }
  function downloadSharedFile() {
    const file=shareDocument?.file;
    if (!file) return;
    const url=URL.createObjectURL(file);
    const link=document.createElement("a");
    link.href=url; link.download=file.name; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),120000);
  }
  const canShareFile = Boolean(shareDocument?.file && navigator.share && navigator.canShare?.({files:[shareDocument.file]}));
  const input = (label,key,type="text",required=false,maxLength=160) => <label>{label}<input type={type} value={draft[key]} required={required} maxLength={maxLength} onChange={e=>update(key,e.target.value)}/></label>;
  const amount = (label,key) => <label>{label}<input type="number" min="0" step="0.01" value={draft[key]} onChange={e=>update(key,e.target.value)}/></label>;
  return <main className="md-admin">
    <header className="md-title"><div><small>ADMIN OPERATIONS</small><h1>Invoices &amp; Receipts</h1><p>Create branded documents for manual and offline sales. These do not change online orders or payment records.</p></div><button type="button" className="md-primary" disabled={busy} onClick={()=>{if(issued || window.confirm("Start a new document and discard the current draft?")){setDraft(blank());setIssued(null);setError("");}}}>+ New document</button></header>
    {error && <p className="md-error" role="alert">{error}</p>}
    <div className="md-workspace">
      <form className="md-editor md-panel" onSubmit={issue}>
        <h2>Document information</h2>
        <fieldset disabled={busy || !!issued}>
        <div className="md-switch">{["invoice","receipt"].map(kind=><button key={kind} type="button" aria-pressed={draft.kind===kind} className={draft.kind===kind?"selected":""} onClick={()=>update("kind",kind)}>{kind==="invoice"?"Invoice":"Receipt"}</button>)}</div>
        <div className="md-fields">{input("Issue date","issueDate","date",true)}{draft.kind==="invoice" && input("Due date","dueDate","date",true)}{input("Customer name","customerName","text",true,120)}{input("Email","email","email")}{input("Phone","phone","tel",false,40)}{input("Address","address","text",false,240)}</div>
        <h3>Items</h3>
        {!issued && catalogLoading && <p className="md-help">Loading products… Custom items are still available.</p>}
        {!issued && (catalogError || catalogMessage) && <p className="md-error">Product catalogue unavailable. <button type="button" onClick={refreshCatalog}>Retry</button> or use a custom item.</p>}
        {draft.items.map((item,i)=>{
          const product = catalog.find(p=>String(p.id)===item.productId);
          const resolved = issued ? item : resolveDocumentItem(item,catalog,resolveProductPrice);
          const custom = item.productId===CUSTOM_ITEM || !!issued;
          const combinations = product?.variationCombinations ?? [];
          return <div className="md-item" key={i}>
            <div className="md-item-heading"><strong>Item {i+1}</strong><button type="button" aria-label={`Remove item ${i+1}`} disabled={draft.items.length===1} onClick={()=>setDraft(d=>({...d,items:d.items.filter((_,j)=>j!==i)}))}>×</button></div>
            {!issued && <label>Product / description<select value={item.productId} onChange={e=>selectProduct(i,e.target.value)} required><option value="">Select a product</option><option value={CUSTOM_ITEM}>+ Custom item</option>{catalog.map(p=><option key={p.id} value={String(p.id)}>{p.name}</option>)}</select></label>}
            {custom && <label>Description<input required maxLength={180} value={item.description} onChange={e=>itemUpdate(i,"description",e.target.value)}/></label>}
            {!issued && product && combinations.length>0 && <label>Variation<select required value={item.combinationId} onChange={e=>itemUpdate(i,"combinationId",e.target.value)}><option value="">Select variation</option>{combinations.filter(c=>c.isActive).map(c=><option key={c.id} value={String(c.id)}>{combinationLabel(c)} — {documentMoney(Math.round(c.price*100))}</option>)}</select></label>}
            {!issued && product && !combinations.length && (product.variationGroups??[]).map(group=><label key={group.id}>{group.groupName}{group.isRequired?" *":""}<select required={group.isRequired} value={item.options?.[group.id]??""} onChange={e=>itemUpdate(i,"options",{...item.options,[group.id]:e.target.value})}><option value="">{group.isRequired?"Select option":"None"}</option>{group.options.map(o=><option key={o.id} value={String(o.id)}>{o.label||o.value}</option>)}</select></label>)}
            <div className="md-item-row"><label>Quantity<input required type="number" min="1" max="9999" step="1" value={item.quantity} onChange={e=>itemUpdate(i,"quantity",e.target.value)}/></label><label>Unit price (GHS)<input required type="number" min="0" step="0.01" readOnly={!custom} value={resolved.price} onChange={e=>itemUpdate(i,"price",e.target.value)}/></label></div>
            {!issued && (product || custom) && <label>Shipping per unit (GHS)<input required type="number" min="0" step="0.01" readOnly={!custom && !resolved.shippingPending} value={resolved.shippingPerUnit} onChange={e=>itemUpdate(i,"shippingPerUnit",e.target.value)} placeholder="Enter confirmed fee"/>{resolved.shippingPending && <small className="md-pending">Catalogue shipping fee is pending. Enter the confirmed fee manually; 0 means free shipping.</small>}</label>}
          </div>;
        })}
        <button type="button" disabled={draft.items.length>=30} onClick={()=>setDraft(d=>({...d,items:[...d.items,newDocumentItem()]}))}>+ Add item</button>
        <h3>Payment and totals</h3><div className="md-fields"><label>Total shipping (GHS)<input type="text" readOnly value={issued ? draft.shipping : prepared?.shipping ?? ""} placeholder="Calculated from items"/><small>Quantity × shipping per unit</small></label>{amount("Discount (GHS)","discount")}{amount("Amount received (GHS)","paid")}<label>Payment method<select value={draft.paymentMethod} onChange={e=>update("paymentMethod",e.target.value)}><option value="">Select method</option>{["Cash","Mobile money","Bank transfer","Card","Other"].map(m=><option key={m}>{m}</option>)}</select></label>{input("Payment reference","reference","text",false,120)}</div>
        <label>Notes / payment instructions<textarea maxLength={500} rows={3} value={draft.notes} onChange={e=>update("notes",e.target.value)}/></label>
        </fieldset>
        {!issued && !preview && <p className="md-help" role="status">{validationMessage}</p>}
        {!issued && <button className="md-primary" disabled={busy || !preview} type="submit">{busy?"Issuing…":`Issue ${draft.kind}`}</button>}
        {issued && <p role="status">Saved successfully: {number(issued)}</p>}
      </form>
      <section className="md-panel md-preview"><div className="md-preview-heading"><h2>{issued?"Issued document":"Live preview"}</h2>{issued && <div className="md-actions"><button type="button" onClick={()=>pdf(issued)}>Download PDF</button><button type="button" onClick={()=>pdf(issued,true)}>Print PDF</button></div>}</div><Preview d={issued?.document || preview} reference={issued?number(issued):"DRAFT — NOT ISSUED"}/></section>
    </div>
    <section className="md-panel md-history"><div className="md-preview-heading"><h2>Document history</h2><button type="button" onClick={load}>Refresh</button></div>{historyError?<p role="alert" className="md-error">{historyError}</p>:!loaded?<p>Loading…</p>:!records.length?<p>No manual documents yet.</p>:<><p>Latest 100 documents</p><div className="md-table-scroll"><table><thead><tr><th>Document</th><th>Customer</th><th>Date</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{records.map(row=><tr key={row.id}><td>{number(row)}</td><td>{row.document.customerName}</td><td>{row.document.issueDate}</td><td>{documentMoney(row.document.totalMinor)}</td><td>{row.document.status}</td><td><div className="md-actions"><button disabled={busy} onClick={()=>{if(!issued && !window.confirm("Open this saved document and discard the current draft?"))return; setDraft(asDraft(row));setIssued(row);setError("");window.scrollTo({top:0,behavior:"smooth"});}}>View</button><button onClick={()=>pdf(row)}>PDF</button><button onClick={()=>pdf(row,true)}>Print</button><button type="button" className="md-primary" disabled={shareBusy} onClick={()=>prepareShare(row)}>Share</button></div></td></tr>)}</tbody></table></div></>}
    {shareDocument && <section className="md-share-panel" aria-label="Share document">
      <div className="md-preview-heading"><h3>Share {number(shareDocument.row)}</h3><button type="button" disabled={shareBusy} onClick={()=>{setShareDocument(null);setShareMessage("");}}>Close</button></div>
      {shareBusy && !shareDocument.file && <p role="status">Preparing PDF…</p>}
      {shareDocument.file && <>
        <p>Share the PDF only with the intended customer. It contains their billing details.</p>
        {canShareFile && <button type="button" className="md-primary" disabled={shareBusy} onClick={shareFile}>Share PDF — choose WhatsApp or Telegram</button>}
        <p className="md-help">{canShareFile?"If your messaging app is not listed, download the PDF and attach it manually.":"This browser does not support direct PDF sharing. Download the PDF, then attach it in your messaging app."}</p>
        <div className="md-actions"><button type="button" onClick={downloadSharedFile}>Download PDF</button><a href="https://web.whatsapp.com/" target="_blank" rel="noopener noreferrer">Open WhatsApp</a><a href="https://web.telegram.org/" target="_blank" rel="noopener noreferrer">Open Telegram</a></div>
      </>}
      {shareMessage && <p role="status">{shareMessage}</p>}
      {!shareBusy && !shareDocument.file && <button type="button" onClick={()=>prepareShare(shareDocument.row)}>Retry</button>}
    </section>}
    </section>
  </main>;
}
