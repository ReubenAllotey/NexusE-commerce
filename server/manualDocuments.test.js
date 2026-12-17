import test from "node:test";
import assert from "node:assert/strict";
import { normalizeManualDocument, moneyMinor, documentLines, paymentInstructions } from "../src/lib/manualDocuments.js";
import { buildManualDocumentPdf } from "./receiptPdf.js";
const sample = {kind:"invoice",issueDate:"2026-12-09",dueDate:"2026-12-16",customerName:"Sample Customer",items:[{description:"Wireless headphones",quantity:2,price:"150.00"},{description:"USB-C charger",quantity:1,price:"80.00"}],shipping:"25",discount:"0",paid:"0",paymentMethod:"Cash"};
test("invoice totals are exact without trusting supplied totals",()=>{const d=normalizeManualDocument({...sample,totalMinor:1});assert.equal(d.totalMinor,40500);assert.equal(d.balanceMinor,40500);assert.equal(d.status,"Unpaid");assert.equal(moneyMinor("0.29"),29);});
test("receipts require a manually recorded payment and method",()=>{assert.throws(()=>normalizeManualDocument({...sample,kind:"receipt"}));assert.throws(()=>normalizeManualDocument({...sample,kind:"receipt",paid:"100",paymentMethod:""}));const d=normalizeManualDocument({...sample,kind:"receipt",paid:"100",paymentMethod:"Cash"});assert.equal(d.status,"Partially paid");assert.equal(d.balanceMinor,30500);});
test("invalid values are rejected",()=>{for(const patch of [{paid:"406"},{discount:"500"},{shipping:"0.001"},{dueDate:"2026-12-01"},{issueDate:"2026-02-31"},{items:[{description:"x",quantity:0,price:"1"}]}])assert.throws(()=>normalizeManualDocument({...sample,...patch}));});
test("branded invoice and receipt PDFs contain document identity and amounts",()=>{for(const kind of ["invoice","receipt"]){const d=normalizeManualDocument({...sample,kind,paid:kind==="receipt"?"405":"0",paymentMethod:"Cash"});const pdf=buildManualDocumentPdf({document:d,document_number:1});const text=pdf.toString("latin1");assert.ok(text.startsWith("%PDF"));assert.ok(text.includes("/Im1 Do"));assert.ok(text.includes(kind==="invoice"?"INV-2026-000001":"REC-2026-000001"));assert.ok(text.includes("GHS 405.00"));assert.ok(text.includes("(Quantity)"));assert.ok(!text.includes("PAYMENT SUCCESSFUL"));}});

import { CUSTOM_ITEM, newDocumentItem, prepareDocumentDraft, resolveDocumentItem } from "../src/lib/manualDocumentCatalog.js";
const resolvePrice = (product, options) => options.find(o=>o.priceDelta>0)?.priceDelta ?? product.price;
const catalog = [{id:"p",name:"Shoes",price:100,shippingFee:5,shippingFeeStatus:"ready",variationGroups:[],variationCombinations:[{id:"red",isActive:true,price:125,selectedOptions:[{groupName:"Color",label:"Red"}]},{id:"old",isActive:false,price:1,selectedOptions:[]}]},{id:"q",name:"Laptop",price:300,shippingFee:null,shippingFeeStatus:"pending",variationGroups:[],variationCombinations:[]}];
test("catalogue combination uses exact price and shipping multiplied by quantity",()=>{
  const d=prepareDocumentDraft({...sample,items:[{...newDocumentItem(),productId:"p",combinationId:"red",quantity:"2"},{...newDocumentItem(),productId:CUSTOM_ITEM,description:"Custom",price:"10",shippingPerUnit:"2",quantity:"3"}]},catalog,resolvePrice);
  assert.equal(d.items[0].description,"Shoes — Color: Red");assert.equal(d.items[0].price,"125.00");assert.equal(d.shipping,"16.00");assert.equal(normalizeManualDocument(d).totalMinor,29600);
});
test("missing/inactive variations and unknown shipping cannot silently fall back",()=>{
  const item={...newDocumentItem(),productId:"p",combinationId:"old"};
  assert.throws(()=>prepareDocumentDraft({...sample,items:[item]},catalog,resolvePrice),/variation/);
  const pending={...newDocumentItem(),productId:"q"};
  assert.throws(()=>prepareDocumentDraft({...sample,items:[pending]},catalog,resolvePrice),/shipping fee/);
  assert.equal(prepareDocumentDraft({...sample,items:[{...pending,shippingPerUnit:"0"}]},catalog,resolvePrice).shipping,"0.00");
});
test("legacy variation groups require selection and use existing price resolver",()=>{
  const p={id:"legacy",name:"Phone",price:100,shippingFee:0,shippingFeeStatus:"ready",variationGroups:[{id:"size",groupName:"Storage",isRequired:true,options:[{id:"64",label:"64GB",priceDelta:120}]}]};
  const base={...newDocumentItem(),productId:p.id};
  assert.ok(resolveDocumentItem(base,[p],resolvePrice).problem);
  const resolved=resolveDocumentItem({...base,options:{size:"64"}},[p],resolvePrice);
  assert.equal(resolved.price,"120.00");assert.equal(resolved.shippingPerUnit,"0.00");
});

test("shipping is calculated for each line and never trusts submitted aggregate",()=>{
  const d=normalizeManualDocument({...sample,shipping:"999",items:[{description:"Shoes",quantity:2,price:"10",shippingPerUnit:"3.50"},{description:"Free shipping",quantity:1,price:"15",shippingPerUnit:"0"}],discount:"2"});
  assert.equal(d.shippingMinor,700);assert.equal(d.totalMinor,4000);
  assert.deepEqual(documentLines(d).map(i=>[i.amountMinor,i.shippingMinor,i.totalMinor]),[[2000,700,2700],[1500,0,1500]]);
  const pdf=buildManualDocumentPdf({document:d,document_number:2}).toString("latin1");
  assert.ok(pdf.includes("(Shipping fee)"));assert.ok(pdf.includes("(GHS 27.00)"));assert.ok(!pdf.includes("(Subtotal)"));assert.ok(!pdf.includes("(Shipping)"));
});
test("free shipping keeps four columns; historical aggregate is represented without guessing",()=>{
  const d=normalizeManualDocument({...sample,shipping:"0"});
  const pdf=buildManualDocumentPdf({document:d,document_number:3}).toString("latin1");
  assert.ok(!pdf.includes("(Shipping fee)"));
  const legacy=normalizeManualDocument(sample);
  assert.equal(documentLines(legacy).at(-1).shippingMinor,2500);
  assert.equal(documentLines(legacy).reduce((s,i)=>s+i.totalMinor,0),legacy.totalMinor);
});
test("required payment method and field-specific errors",()=>{
  assert.throws(()=>normalizeManualDocument({...sample,paymentMethod:""}),/Payment method is required/);
  assert.throws(()=>normalizeManualDocument({...sample,customerName:""}),/Customer name is required/);
  assert.throws(()=>normalizeManualDocument({...sample,email:"bad"}),/valid customer email/);
});
test("payment instructions do not masquerade as actual payment references",()=>{
  const d=normalizeManualDocument({...sample,paymentMethod:"Mobile money",reference:""});
  assert.equal(d.reference,"");assert.equal(d.status,"Unpaid");
  assert.ok(paymentInstructions(d.paymentMethod).join(" ").includes("055 642 8948"));
  assert.ok(paymentInstructions("Bank transfer").join(" ").includes("1441004648542"));
  assert.equal(paymentInstructions("Cash").length,0);
  assert.ok(buildManualDocumentPdf({document:d,document_number:4}).toString("latin1").includes("055 642 8948"));
});
test("manual invoice status follows actual recorded amount; receipt cannot become unpaid",()=>{
  assert.equal(normalizeManualDocument({...sample,paid:"405"}).status,"Paid");
  assert.equal(normalizeManualDocument({...sample,paid:"0"}).status,"Unpaid");
  assert.throws(()=>normalizeManualDocument({...sample,kind:"receipt",paid:"0"}),/receipt requires/);
});
