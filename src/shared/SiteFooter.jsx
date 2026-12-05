import { usePwaInstall } from "./pwaInstall";
import { Link } from "react-router-dom";
import logoSymbol from "../assets/images/nexus-symbol-pwa-192-1.png";

const footerLinks = {
  support: [
    { label: "Accra, Ghana" },
    { label: "mynexushub@gmail.com", href: "mailto:mynexushub@gmail.com" },
    { label: "+233556428948", href: "tel:+233556428948" },
  ],
  account: [
    { label: "My Account", to: "/profile/dashboard" },
    { label: "Login", to: "/register/login" },
    { label: "Register", to: "/register/signup" },
    { label: "Cart", to: "/cart" },
    { label: "Wishlist", to: "/wishlist" },
    { label: "Shop", to: "/products" },
  ],
  quickLink: [
    { label: "About", to: "/about" },
    { label: "Contact", to: "/contact" },
    { label: "Privacy Policy", to: "/privacy-policy" },
    { label: "Terms and Conditions", to: "/terms-and-conditions" },
  ],
};

const socialLinks = [
  {
    label: "Facebook",
    href: "https://www.facebook.com/share/1HoDuuHb43/?mibextid=wwXIfr",
    short: "f",
  },
  {
    label: "TikTok",
    href: "https://www.tiktok.com/@nexusimporthub?_r=1&_t=ZS-98u5xJbNI5V",
    short: "t",
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/nexus_importhub?igsh=eGwwb29rd3I5Y2wz&utm_source=qr",
    short: "i",
  },
];

function SiteFooter({ logoAlt = "Nexus Import Hub logo" }) {
  const pwa = usePwaInstall();

  const openInstall = () => {
    window.dispatchEvent(new CustomEvent("nexus:open-install"));
  };

  return (
    <footer className="site-footer" id="footer">
      <div className="site-shell site-footer__inner">
        <div className="site-footer__brand">
          <div className="site-footer__brand-row">
            <img src={logoSymbol} alt={logoAlt} className="site-footer__logo site-footer__logo-symbol" />
            <div>
              <h3>Nexus Import Hub</h3>
            </div>
          </div>
          <p className="site-footer__description">
            Shop beyond borders with confidence. Nexus Import Hub connects you to quality products from China,
            offering secure payments, seamless order tracking, reliable shipping and doorstep delivery across Ghana.
          </p>
          <p className="site-footer__newsletter-note">Newsletter subscriptions are not yet available.</p>
          <form className="site-footer__form" onSubmit={(event) => event.preventDefault()}>
            <label className="sr-only" htmlFor="site-footer-email">Email address</label>
            <input id="site-footer-email" type="email" placeholder="Enter your email address" autoComplete="email" />
            <button type="submit" disabled title="Newsletter subscriptions are not yet available">Subscribe</button>
          </form>
        </div>

        <div className="site-footer__column">
          <h3>Support</h3>
          {footerLinks.support.map((item) => (
            item.href ? <a href={item.href} key={item.label}>{item.label}</a> : <span key={item.label}>{item.label}</span>
          ))}
        </div>

        <div className="site-footer__column">
          <h3>Account</h3>
          {footerLinks.account.map((item) => (
            <Link to={item.to} key={item.label}>
              {item.label}
            </Link>
          ))}
        </div>

        <div className="site-footer__column">
          <h3>Quick Link</h3>
          {footerLinks.quickLink.map((item) => (
            <Link to={item.to} key={item.label}>
              {item.label}
            </Link>
          ))}
        </div>

        <div className="site-footer__column">
          <h3>Connect</h3>
          <div className="site-footer__socials" aria-label="Social links">
            {socialLinks.map((item) => (
              <a
                key={item.label}
                href={item.href}
                target="_blank"
                rel="noreferrer"
                aria-label={item.label}
              >
                {item.short}
              </a>
            ))}
          </div>
          <div className="site-footer__install-section">
            {pwa.installed ? (
              <span className="site-footer__install-status">Nexus App Installed</span>
            ) : (
              <button type="button" className="site-footer__install" onClick={openInstall}>
                <strong>Add Nexus to Home Screen</strong>
                <span>
                  {pwa.isIos
                    ? "Use your browser menu to install Nexus."
                    : "Install Nexus for faster access and order updates."}
                </span>
                <em>Install Nexus</em>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="site-shell site-footer__bottom">
        <p>Copyright @ Nexus 2026</p>
      </div>
    </footer>
  );
}

export default SiteFooter;
