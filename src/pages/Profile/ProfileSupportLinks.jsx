import { Link } from "react-router-dom";

const number = String(import.meta.env.VITE_WHATSAPP_NUMBER || "").trim();
const whatsappUrl = /^\d{10,15}$/.test(number)
  ? `https://wa.me/${number}?text=${encodeURIComponent("Hello Nexus Import Hub, I need help with my account.")}`
  : "";

export default function ProfileSupportLinks() {
  return <div className="profile-form-support">
    <Link to="/profile/support">Need help?</Link>
    {whatsappUrl && <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">WhatsApp support</a>}
  </div>;
}
