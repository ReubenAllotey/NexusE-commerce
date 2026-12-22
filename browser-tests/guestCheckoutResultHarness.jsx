import React from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import {PaymentStatusPage} from "../src/pages/payment/payment.jsx";
import {savePaymentSession} from "../src/pages/payment/paymentStorage.js";
import "../src/App.css";

const mode=new URLSearchParams(location.search).get("mode") || "success";
if(new URLSearchParams(location.search).has("dark")) document.body.dataset.theme="dark";
const order={id:"order-1",orderNumber:"ORD-202612221155711409-CD8ABE9C",customerEmail:"guest-with-a-long-email-address@example.test",status:"preorder_received"};
const payment={id:"pay-1",order_id:order.id,provider_reference:"PAY-202612221155711409-CD8ABE9C",amount:1,amount_minor:100,status:"successful",currency:"GHS",payment_method:"mobile-money"};
savePaymentSession({guestCheckout:true,guestAccessToken:"synthetic-token",paymentReference:payment.provider_reference,customerEmail:order.customerEmail,orderNumber:order.orderNumber,status:"initiated",amount:1,updatedAt:new Date().toISOString()});
window.fetch=async url=>{
  if(String(url).startsWith("/api/paystack/verify/") && mode==="sync") return new Response(JSON.stringify({ok:false,paymentVerified:true,orderSynchronization:"pending",message:"Synchronization pending"}),{status:503});
  if(String(url).startsWith("/api/paystack/verify/")) return Response.json({ok:true,data:{status:mode==="failed"?"failed":"success",amount:100},order,payment,accountCreated:true,email:order.customerEmail});
  if(String(url).startsWith("/api/receipts/")) return Response.json({ok:true,receipt:{orderNumber:order.orderNumber,paymentReference:payment.provider_reference,paymentMethod:"mobile-money",amountPaid:1,orderStatus:"preorder_received"}});
  throw new Error("Unexpected request");
};
createRoot(document.getElementById("root")).render(<MemoryRouter initialEntries={["/payment/success?reference="+payment.provider_reference]}><PaymentStatusPage authReady variant="success"/></MemoryRouter>);
setTimeout(()=>{
  const card=document.querySelector(".payment-status-card");
  const buttons=[...document.querySelectorAll(".payment-status-card .payment-button")];
  const contained=buttons.every(button=>{const b=button.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&b.height>=44&&b.height<=80;});
  const text=document.body.innerText;
  const result={mode,width:innerWidth,contained,noOverflow:document.documentElement.scrollWidth<=innerWidth+1,
    correctStatus:mode==="success"?text.includes("Pre-order Received")&&!text.includes("preorder_received"):mode==="sync"?text.includes("Finalizing your order")&&text.includes("Check Payment Status"):text.includes("Payment Unsuccessful"),
    correctActions:mode==="success"?buttons.some(b=>b.textContent==="Sign in to track order")&&buttons.some(b=>b.textContent==="Reset password")&&buttons.some(b=>b.textContent==="Download Receipt")&&!buttons.some(b=>b.textContent==="View Order"):true,
    cardPresent:!!card};
  document.body.dataset.testResult=JSON.stringify(result);
},1600);
