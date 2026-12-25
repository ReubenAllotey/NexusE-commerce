import DatabaseHealthPanel from "./DatabaseHealthPanel.jsx";

export default function DatabaseHealthPage() {
  return (
    <div className="admin-dashboard-main database-health-page">
      <header className="admin-dashboard-topbar">
        <div className="admin-dashboard-topbar__title">
          <h1>Database Health</h1>
          <span>Monitor database availability, checkout protection and usage.</span>
        </div>
      </header>
      <DatabaseHealthPanel />
    </div>
  );
}
