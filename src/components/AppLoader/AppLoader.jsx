import { useEffect, useState } from "react";
import logo from "../../assets/images/nexus-symbol-pwa-192-1.png";
import "./AppLoader.css";

const SPLASH_DURATION = 1500;
const FADE_DURATION = 500;

function AppLoader() {
  const [logoLoaded, setLogoLoaded] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    if (!logoLoaded) {
      return undefined;
    }

    const fadeTimer = window.setTimeout(() => {
      setIsExiting(true);
    }, SPLASH_DURATION);
    const removeTimer = window.setTimeout(() => {
      setIsVisible(false);
    }, SPLASH_DURATION + FADE_DURATION);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [logoLoaded]);

  if (!isVisible) {
    return null;
  }

  return (
    <div
      className={`app-loader${isExiting ? " app-loader--exiting" : ""}`}
      role="status"
      aria-label="Loading Nexus Import Hub"
    >
      <div className="app-loader__content">
        <img
          className={`app-loader__logo${logoLoaded ? " is-ready" : ""}`}
          src={logo}
          alt=""
          onLoad={() => setLogoLoaded(true)}
          onError={() => setLogoLoaded(true)}
        />
        <div className={`app-loader__brand${logoLoaded ? " is-ready" : ""}`} aria-hidden="true">
          <span className="app-loader__brand-main">
            {Array.from("NEXUS").map((letter, index) => (
              <span key={index} style={{ "--letter-index": index }}>{letter}</span>
            ))}
          </span>
          <span className="app-loader__brand-sub">
            {"IMPORT HUB".split(" ").map((word, wordIndex) => (
              <span className="app-loader__brand-word" key={word}>
                {Array.from(word).map((letter, index) => (
                  <span key={index} style={{ "--letter-index": 5 + wordIndex * 6 + index }}>{letter}</span>
                ))}
              </span>
            ))}
          </span>
        </div>
        <p className="app-loader__tagline">Quality you can afford</p>
        <div
          className={`app-loader__progress${logoLoaded ? " is-ready" : ""}`}
          role="progressbar"
          aria-label="Loading Nexus Import Hub"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span className="app-loader__progress-bar" />
        </div>
      </div>
    </div>
  );
}

export default AppLoader;
