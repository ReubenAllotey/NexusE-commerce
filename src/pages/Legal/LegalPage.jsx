import { Link } from "react-router-dom";
import logoImage from "../../assets/images/nexusLogomain.png";
import SiteFooter from "../../shared/SiteFooter";

function LegalPage({ eyebrow, title, intro, effectiveDate, sections }) {
  return (
    <main className="legal-page">
      <header className="legal-hero">
        <div className="site-shell legal-hero__inner">
          <Link to="/" className="legal-hero__brand" aria-label="Nexus Import Hub home">
            <img src={logoImage} alt="Nexus Import Hub" />
          </Link>
          <p className="legal-hero__eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="legal-hero__intro">{intro}</p>
          <p className="legal-hero__date">Effective date: {effectiveDate}</p>
        </div>
      </header>

      <div className="site-shell legal-layout">
        <aside className="legal-toc" aria-label="Table of contents">
          <p className="legal-toc__title">Contents</p>
          <nav>
            {sections.map((section) => (
              <a href={`#${section.id}`} key={section.id}>
                {section.title}
              </a>
            ))}
          </nav>
        </aside>

        <article className="legal-document">
          {sections.map((section) => (
            <section className="legal-section" id={section.id} key={section.id}>
              <p className="legal-section__number">{section.number}</p>
              <h2>{section.title}</h2>
              {section.content.map((paragraph, index) => (
                <p key={`${section.id}-paragraph-${index}`}>{paragraph}</p>
              ))}
              {section.notes ? section.notes.map((note) => (
                <p className={`legal-section__note legal-section__note--${note.kind}`} key={note.text}>
                  <strong>{note.label}:</strong> {note.text}
                </p>
              )) : null}
              {section.items ? (
                <ul>
                  {section.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              ) : null}
            </section>
          ))}
        </article>
      </div>

      <SiteFooter logoSrc={logoImage} logoAlt="Nexus Import Hub" />
    </main>
  );
}

export default LegalPage;
