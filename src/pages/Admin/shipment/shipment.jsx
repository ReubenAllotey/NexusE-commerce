import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { loadAdminSession } from "../Auth/adminAuthStorage";
import { formatShortDate } from "../adminHelpers";
import { supabase } from "../../../lib/supabaseClient";
import { useProducts } from "../../Products/productData";
import { loadAdminBatches } from "../../../shared/batchStorage";
import ShipmentTrack from "../../../shared/ShipmentTrack";
import {
  archiveShipmentTrack,
  loadAdminShipmentTracks,
  saveShipmentTrack,
  saveShipmentTrackStages,
} from "../../../shared/shipmentStorage";

const EMPTY_TRACK = {
  id: "",
  batchId: "",
  freightType: "air",
  headline: "",
  announcement: "",
  currentStep: 0,
  currentStatus: "preparing",
  estimatedDeparture: "",
  estimatedArrival: "",
};

const EMPTY_FEE = { productId: "", newShippingFee: "" };

function clean(value) {
  return String(value ?? "").trim();
}

function formatGhs(value) {
  return `GHS ${Number(value || 0).toFixed(2)}`;
}

function formatNotificationSummary(summary = {}) {
  return ["pending", "queued", "processing", "sent", "failed", "skipped", "manual_review"]
    .filter((status) => Number(summary[status] || 0) > 0)
    .map((status) => `${status} ${summary[status]}`)
    .join(" · ") || "Not generated";
}

function notificationCount(summary = {}, status) {
  return Number(summary[status] || 0);
}

function SummaryCard({ title, value, note }) {
  return (
    <article className="admin-products-metric admin-shipment-metric">
      <span>{title}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

function TrackRow({ track, onEdit, onView, onManage, onDelete, onStageSelect, saving }) {
  return (
    <article className="admin-shipment-card">
      <div className="admin-shipment-card__header">
        <div>
          <p>{track.batchNumber || "Managed batch"}</p>
          <h3>{track.headline || track.stepLabel}</h3>
          <span>{track.announcement || "Tracking updates are synced to eligible customer orders."}</span>
        </div>
        <span className="admin-shipment-pill">{track.shippingMethodLabel}</span>
      </div>
      <ShipmentTrack stepStates={track.stepStates} interactive onStepSelect={(step, index) => onStageSelect(track, step, index)} saving={saving} />
      <div className="admin-shipment-card__progress" aria-label={`${track.progressPercent}% complete`}>
        <span style={{ width: `${track.progressPercent}%` }} />
      </div>
      <div className="admin-shipment-card__meta">
        <div><span>Stage</span><strong>{track.currentStatusLabel}</strong></div>
        <div><span>Progress</span><strong>{track.completedStageCount}/{track.totalStageCount} stages</strong></div>
        <div><span>Departure</span><strong>{formatShortDate(track.estimatedDeparture)}</strong></div>
        <div><span>Arrival</span><strong>{formatShortDate(track.estimatedArrival)}</strong></div>
        <div><span>Updated</span><strong>{formatShortDate(track.updatedAt)}</strong></div>
      </div>
      <div className="admin-shipment-card__actions">
        <button type="button" className="admin-products-action admin-products-action--edit" onClick={onView}>View</button>
        <button type="button" className="admin-products-action admin-products-action--edit" onClick={onEdit}>Edit</button>
        <button type="button" className="admin-products-action admin-products-action--edit" onClick={onManage}>Manage Stages</button>
        <button type="button" className="admin-products-action admin-products-action--delete" onClick={onDelete}>Delete</button>
      </div>
    </article>
  );
}

function ShipmentPage({ authUser = null }) {
  const session = authUser ?? loadAdminSession();
  const [batches, setBatches] = useState([]);
  const [tracks, setTracks] = useState([]);
  const [selectedTrack, setSelectedTrack] = useState(null);
  const [stageTrack, setStageTrack] = useState(null);
  const [stageDraft, setStageDraft] = useState([]);
  const [trackDraft, setTrackDraft] = useState(EMPTY_TRACK);
  const [trackModalOpen, setTrackModalOpen] = useState(false);
  const [shippingParams] = useSearchParams();
  const requestedProductId = shippingParams.get("productId") || "";
  const [feeModalOpen, setFeeModalOpen] = useState(Boolean(requestedProductId));
  const [feeDraft, setFeeDraft] = useState(() => ({
    productId: requestedProductId,
    newShippingFee: requestedProductId ? shippingParams.get("newShippingFee") || "" : "",
  }));
  const [feeSearch, setFeeSearch] = useState("");
  const [feePreview, setFeePreview] = useState(null);
  const [feePreviewPage, setFeePreviewPage] = useState(1);
  const [feePreviewLoading, setFeePreviewLoading] = useState(false);
  const [feeHistory, setFeeHistory] = useState([]);
  const [feeHistoryFilters, setFeeHistoryFilters] = useState({ search: "", from: "", to: "", type: "", notificationStatus: "" });
  const [feeHistoryPage, setFeeHistoryPage] = useState(1);
  const [feeHistoryTotalPages, setFeeHistoryTotalPages] = useState(1);
  const [feeHistoryLoading, setFeeHistoryLoading] = useState(true);
  const [feeHistoryError, setFeeHistoryError] = useState("");
  const [selectedFeeHistory, setSelectedFeeHistory] = useState(null);
  const [feeHistoryDetailsLoading, setFeeHistoryDetailsLoading] = useState(false);
  const [feeHistoryDetailsError, setFeeHistoryDetailsError] = useState("");
  const [feeHistoryDetailSearch, setFeeHistoryDetailSearch] = useState("");
  const [feeHistoryDetailStatus, setFeeHistoryDetailStatus] = useState("");
  const [feeHistoryDetailPage, setFeeHistoryDetailPage] = useState(1);
  const [recoveringAdjustmentId, setRecoveringAdjustmentId] = useState("");
  const [feeRecoveryFeedback, setFeeRecoveryFeedback] = useState("");
  const [loading, setLoading] = useState(true);
  const [trackLoadError, setTrackLoadError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingFee, setSavingFee] = useState(false);
  const [savingStages, setSavingStages] = useState(false);
  const [savingTrackId, setSavingTrackId] = useState("");
  const { products, loading: productsLoading, refresh: refreshProducts } = useProducts();

  const refresh = async () => {
    setLoading(true);
    setError("");
    setFeeHistoryLoading(true);
    setFeeHistoryError("");
    const [batchResult, trackResult] = await Promise.all([
      loadAdminBatches().catch((loadError) => ({ error: loadError })),
      loadAdminShipmentTracks(),
    ]);

    if (batchResult?.error) setError(batchResult.error.message || "Unable to load managed batches.");
    else setBatches(batchResult ?? []);
    if (!trackResult.ok) {
      setTrackLoadError(trackResult.message || "Unable to load shipment tracks.");
    } else {
      setTrackLoadError("");
      setTracks(trackResult.tracks);
    }
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      setFeeHistoryError("Your administrator session has expired. Please sign in again.");
    } else {
      try {
        const historyParams = new URLSearchParams({ page: String(feeHistoryPage), pageSize: "10" });
        Object.entries(feeHistoryFilters).forEach(([key, value]) => { if (value) historyParams.set(key, value); });
        const historyResponse = await fetch(`/api/admin/shipping-fee-adjustment/history?${historyParams.toString()}`, { headers: { Authorization: `Bearer ${accessToken}` } });
        const historyBody = await historyResponse.json().catch(() => ({}));
        if (!historyResponse.ok || !historyBody.ok || !Array.isArray(historyBody.history)) throw new Error(historyBody.message || "Unable to load shipping adjustment history.");
        setFeeHistory(historyBody.history);
        setFeeHistoryTotalPages(Math.max(1, Number(historyBody.total_pages) || 1));
      } catch (historyError) {
        setFeeHistoryError(historyError.message || "Unable to load shipping adjustment history.");
      }
    }
    setFeeHistoryLoading(false);
    setLoading(false);
    return {
      ok: !batchResult?.error && Boolean(trackResult.ok),
      message: batchResult?.error?.message || trackResult.message || "",
    };
  };

  // Filter and pagination changes intentionally reload the authoritative history endpoint.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const loadHistory = async () => { await refresh(); }; void loadHistory(); }, [feeHistoryFilters, feeHistoryPage]);

  const openFeeHistoryDetails = async (entry) => {
    setSelectedFeeHistory({ ...entry, affected_orders: [] });
    setFeeHistoryDetailsLoading(true);
    setFeeHistoryDetailsError("");
    setFeeHistoryDetailSearch("");
    setFeeHistoryDetailStatus("");
    setFeeHistoryDetailPage(1);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) throw new Error("Your administrator session has expired. Please sign in again.");
      const response = await fetch(`/api/admin/shipping-fee-adjustment/history/details?adjustmentId=${encodeURIComponent(entry.id)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok || !body.adjustment) throw new Error(body.message || "Unable to load adjustment details.");
      setSelectedFeeHistory(body.adjustment);
    } catch (detailsError) {
      setFeeHistoryDetailsError(detailsError.message || "Unable to load adjustment details.");
    } finally {
      setFeeHistoryDetailsLoading(false);
    }
  };

  const recoverAdjustmentNotifications = async (adjustmentId) => {
    if (!window.confirm("Recover all eligible shipping adjustment notices for this adjustment? This queues one notice per eligible affected order and does not repeat the financial adjustment.")) return;
    setRecoveringAdjustmentId(adjustmentId);
    setFeeRecoveryFeedback("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) throw new Error("Your administrator session has expired. Please sign in again.");
      const response = await fetch("/api/admin/shipping-fee-adjustment/notifications/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ adjustmentId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) throw new Error(body.message || "Unable to recover adjustment notifications.");
      const results = Array.isArray(body.results) ? body.results : [];
      const queued = results.filter((entry) => entry.status === "queued").length;
      const reasons = [...new Set(results.map((entry) => entry.error).filter(Boolean))];
      setFeeRecoveryFeedback(`${queued} notice${queued === 1 ? "" : "s"} queued for email delivery. ${results.length - queued} not queued.${reasons.length ? ` ${reasons.join(" · ")}` : ""} Shipping fees and credits are unchanged.`);
      await refresh();
      if (selectedFeeHistory?.id === adjustmentId) await openFeeHistoryDetails(selectedFeeHistory);
    } catch (recoveryError) {
      setFeeRecoveryFeedback(recoveryError.message || "Unable to recover adjustment notifications.");
    } finally {
      setRecoveringAdjustmentId("");
    }
  };

  if (!session) return <Navigate to="/admin/login" replace />;

  const closeDialogs = () => {
    setTrackModalOpen(false);
    setFeeModalOpen(false);
    setSelectedTrack(null);
    setStageTrack(null);
    setStageDraft([]);
    setError("");
    setFeeDraft(EMPTY_FEE);
    setFeeSearch("");
    setFeePreview(null);
  };

  const openNew = () => {
    const openBatch = batches.find((batch) => batch.status === "open") ?? batches[0];
    setTrackDraft({ ...EMPTY_TRACK, batchId: openBatch?.id ?? "" });
    setSelectedTrack(null);
    setTrackModalOpen(true);
    setFeeModalOpen(false);
    setError("");
  };

  const openEdit = (track) => {
    setTrackDraft({
      id: track.id,
      batchId: track.batchId,
      freightType: track.freightType,
      headline: track.headline,
      announcement: track.announcement,
      currentStep: track.currentStep,
      currentStatus: track.currentStatus,
      estimatedDeparture: track.estimatedDeparture ?? "",
      estimatedArrival: track.estimatedArrival ?? "",
    });
    setSelectedTrack(null);
    setTrackModalOpen(true);
    setFeeModalOpen(false);
    setError("");
  };

  const openManageStages = (track) => {
    setStageTrack(track);
    setStageDraft((track.stages ?? []).map((stage, index) => ({
      ...stage,
      position: index,
      completedAt: stage.completedAt ? String(stage.completedAt).slice(0, 10) : "",
    })));
    setSelectedTrack(null);
    setTrackModalOpen(false);
    setFeeModalOpen(false);
    setError("");
  };

  const updateStage = (stageId, field, value) => {
    setStageDraft((current) => current.map((stage) => (stage.id || stage.key) === stageId ? { ...stage, [field]: value } : stage));
  };

  const setStageCompleted = (index, completed) => {
    if (completed && stageDraft.slice(0, index).some((stage) => !stage.isCompleted)) {
      setError("Complete shipment stages in order. Finish earlier stages before later stages.");
      return;
    }
    setError("");
    setStageDraft((current) => current.map((stage, stageIndex) => {
      if (stageIndex < index) return stage;
      if (stageIndex === index) return { ...stage, isCompleted: completed, completedAt: completed ? stage.completedAt : "" };
      return completed ? stage : { ...stage, isCompleted: false, completedAt: "" };
    }));
  };

  const moveStage = (index, direction) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= stageDraft.length) return;
    setStageDraft((current) => {
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next.map((stage, position) => ({ ...stage, position }));
    });
  };

  const addStage = () => {
    setStageDraft((current) => ([...current, {
      id: "",
      key: `stage-${Date.now()}`,
      label: "New stage",
      description: "",
      position: current.length,
      isCompleted: false,
      completedAt: "",
    }]));
  };

  const addDeliveryStage = () => {
    if (stageDraft.some((stage) => clean(stage.key).toLowerCase() === "delivered")) {
      setError("This shipment already has a delivery confirmation stage.");
      return;
    }
    setError("");
    setStageDraft((current) => ([...current, {
      id: "",
      key: "delivered",
      label: "Delivered",
      description: "Shipment delivered to customer.",
      position: current.length,
      isCompleted: false,
      completedAt: "",
    }]));
  };

  const removeStage = (stage, index) => {
    if (!window.confirm(`Remove stage "${stage.label || `Stage ${index + 1}`}"? Existing shipment history will be preserved.`)) return;
    setStageDraft((current) => current.filter((_, itemIndex) => itemIndex !== index).map((item, position) => ({ ...item, position })));
  };

  const handleSaveStages = async (event) => {
    event.preventDefault();
    if (!stageTrack || stageDraft.length === 0) {
      setError("Add at least one shipment stage before saving.");
      return;
    }
    if (stageDraft.some((stage) => !clean(stage.label))) {
      setError("Every shipment stage needs a name.");
      return;
    }
    if (stageDraft.some((stage) => !/^[a-z0-9_-]+$/i.test(clean(stage.key)))) {
      setError("Each stage needs a stable key using letters, numbers, hyphens, or underscores.");
      return;
    }
    const stageKeys = stageDraft.map((stage) => clean(stage.key).toLowerCase());
    if (new Set(stageKeys).size !== stageKeys.length) {
      setError("Each shipment stage must have a unique stable key.");
      return;
    }
    const firstPendingStage = stageDraft.findIndex((stage) => !stage.isCompleted);
    if (firstPendingStage >= 0 && stageDraft.slice(firstPendingStage + 1).some((stage) => stage.isCompleted)) {
      setError("Complete shipment stages in order. Finish earlier stages before later stages.");
      return;
    }
    if (savingStages) return;
    setSavingStages(true);
    setSavingTrackId(stageTrack.id);
    setError("");
    try {
      const result = await saveShipmentTrackStages(stageTrack.id, stageDraft.map((stage, position) => ({
        id: stage.id || null,
        stage_key: clean(stage.key) || `stage-${position + 1}`,
        stage_name: clean(stage.label),
        description: clean(stage.description),
        position,
        is_completed: Boolean(stage.isCompleted),
        completed_at: stage.isCompleted ? stage.completedAt || null : null,
      })));
      if (!result.ok) {
        setError(result.message);
        return;
      }

      // Keep the modal truthful immediately, then confirm the complete track
      // reload before closing it. This avoids stale local state masking a
      // successful RPC or a failed follow-up query.
      if (result.stages.length > 0) {
        setStageDraft(result.stages.map((stage, position) => ({
          ...stage,
          position,
          completedAt: stage.completedAt ? String(stage.completedAt).slice(0, 10) : "",
        })));
      }
      const refreshed = await refresh();
      if (!refreshed.ok) {
        setError(`Stages were saved, but the latest shipment data could not be loaded. ${refreshed.message}`.trim());
        return;
      }
      setStageTrack(null);
      setStageDraft([]);
    } catch (saveError) {
      setError(saveError?.message || "Unable to save shipment stages.");
    } finally {
      setSavingStages(false);
      setSavingTrackId("");
    }
  };

  const handleStageSelect = async (track, _selectedStep, selectedIndex) => {
    if (savingStages) return;
    const sourceStages = Array.isArray(track.stages) ? track.stages : [];
    const selectedStage = sourceStages[selectedIndex];
    if (!selectedStage) {
      setError("This shipment has no configurable stages to update.");
      return;
    }

    const stageKey = clean(selectedStage.key).toLowerCase();
    const isDeliveryStage = ["delivered", "delivery_completed", "delivery-completed"].includes(stageKey);
    const completionMessage = isDeliveryStage
      ? `Confirm that ${selectedStage.label} has actually occurred. This will complete the delivery stage and mark the shipment delivered.`
      : `Set ${selectedStage.label} as the current active stage? Earlier stages will be completed and later stages will remain pending.`;
    if (!window.confirm(completionMessage)) return;

    const completionDate = new Date().toISOString().slice(0, 10);
    const nextStages = sourceStages.map((stage, index) => {
      const isCompleted = isDeliveryStage ? index <= selectedIndex : index < selectedIndex;
      return {
        id: stage.id || null,
        stage_key: clean(stage.key),
        stage_name: clean(stage.label),
        description: clean(stage.description),
        position: index,
        is_completed: isCompleted,
        completed_at: isCompleted ? stage.completedAt || completionDate : null,
      };
    });

    setSavingStages(true);
    setSavingTrackId(track.id);
    setError("");
    try {
      const result = await saveShipmentTrackStages(track.id, nextStages);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const refreshed = await refresh();
      if (!refreshed.ok) {
        setError(`Stage saved, but the latest shipment data could not be loaded. ${refreshed.message}`.trim());
      }
    } catch (saveError) {
      setError(saveError?.message || "Unable to update shipment progress.");
    } finally {
      setSavingStages(false);
      setSavingTrackId("");
    }
  };

  const handleDeleteTrack = async (track) => {
    const reference = track.batchNumber || track.id;
    const linkedOrders = track.orderCount > 0 ? ` ${track.orderCount} linked order${track.orderCount === 1 ? " is" : "s are"} present; orders and history will not be deleted.` : "";
    if (!window.confirm(`Archive shipment track ${reference} (${track.shippingMethodLabel})?${linkedOrders}`)) return;
    setError("");
    const result = await archiveShipmentTrack(track.id);
    if (!result.ok) setError(result.message);
    else await refresh();
  };

  const handleTrackChange = (field, value) => {
    setTrackDraft((current) => ({ ...current, [field]: value }));
  };

  const handleSaveTrack = async (event) => {
    event.preventDefault();
    if (!trackDraft.batchId) {
      setError("Select a managed batch before saving.");
      return;
    }
    setSaving(true);
    setError("");
    const result = await saveShipmentTrack(trackDraft);
    if (!result.ok) {
      setError(result.message);
      setSaving(false);
      return;
    }
    await refresh();
    setTrackModalOpen(false);
    setTrackDraft(EMPTY_TRACK);
    setSaving(false);
  };

  const selectedFeeProduct = products.find((product) => String(product.id) === String(feeDraft.productId));
  const filteredFeeProducts = products.filter((product) => {
    const query = clean(feeSearch).toLowerCase();
    return !query || [product.name, product.slug, product.id].some((value) => clean(value).toLowerCase().includes(query));
  });

  const getAdminAccessToken = async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data?.session?.access_token) throw new Error("Your administrator session has expired. Please sign in again.");
    return data.session.access_token;
  };

  const handlePreviewFee = async (event) => {
    event.preventDefault();
    const amount = Number(feeDraft.newShippingFee);
    if (!selectedFeeProduct || !clean(feeDraft.newShippingFee) || !Number.isFinite(amount) || amount < 0) {
      setError("Select a product and enter a valid non-negative shipping fee.");
      return;
    }
    setFeePreviewLoading(true);
    setError("");
    try {
      const token = await getAdminAccessToken();
      const response = await fetch("/api/admin/shipping-fee-adjustment/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ productId: selectedFeeProduct.id, newShippingFee: amount }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) throw new Error(body.message || "Unable to preview the shipping fee adjustment.");
      setFeePreview(body.preview);
      setFeePreviewPage(1);
    } catch (previewError) {
      setError(previewError.message || "Unable to preview the shipping fee adjustment.");
    } finally {
      setFeePreviewLoading(false);
    }
  };

  const handleApplyFee = async () => {
    if (!feePreview || savingFee) return;
    setSavingFee(true);
    setError("");
    try {
      const token = await getAdminAccessToken();
      const response = await fetch("/api/admin/shipping-fee-adjustment/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ productId: feePreview.productId, newShippingFee: Number(feePreview.newShippingFee), expectedOldShippingFee: feePreview.currentShippingFee == null ? -1 : feePreview.currentShippingFee, operationId: crypto.randomUUID() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) throw new Error(body.message || "Unable to apply the shipping fee adjustment.");
      await refreshProducts();
      await refresh();
      setFeeModalOpen(false);
      setFeePreviewPage(1);
      setFeePreview(null);
      setFeeDraft(EMPTY_FEE);
    } catch (applyError) {
      setError(applyError.message || "Unable to apply the shipping fee adjustment.");
    } finally {
      setSavingFee(false);
    }
  };

  const activeTracks = tracks.filter((track) => track.currentStatus !== "delivered");
  const previewOrders = Array.isArray(feePreview?.orders) ? feePreview.orders : [];
  const previewPageSize = 8;
  const previewPageCount = Math.max(1, Math.ceil(previewOrders.length / previewPageSize));
  const visiblePreviewOrders = previewOrders.slice((feePreviewPage - 1) * previewPageSize, feePreviewPage * previewPageSize);
  const previewExcluded = Array.isArray(feePreview?.excludedOrders) ? feePreview.excludedOrders : [];
  const airTracks = tracks.filter((track) => track.freightType === "air");
  const seaTracks = tracks.filter((track) => track.freightType === "sea");
  const completedTracks = tracks.filter((track) => track.currentStatus === "delivered");
  const detailOrders = Array.isArray(selectedFeeHistory?.affected_orders) ? selectedFeeHistory.affected_orders : [];
  const filteredDetailOrders = detailOrders.filter((order) => {
    const query = clean(feeHistoryDetailSearch).toLowerCase();
    const matchesSearch = !query || [order.order_reference, order.customer_name].some((value) => clean(value).toLowerCase().includes(query));
    const matchesStatus = !feeHistoryDetailStatus || clean(order.notification_status).toLowerCase() === feeHistoryDetailStatus;
    return matchesSearch && matchesStatus;
  });
  const detailPageSize = 25;
  const detailPageCount = Math.max(1, Math.ceil(filteredDetailOrders.length / detailPageSize));
  const visibleDetailOrders = filteredDetailOrders.slice((feeHistoryDetailPage - 1) * detailPageSize, feeHistoryDetailPage * detailPageSize);

  return (
    <main className="admin-products-page admin-shipment-page">
      <section className="admin-products-shell admin-shipment-shell">
        <header className="admin-products-header admin-shipment-header">
          <div><p>Admin operations</p><h1>Shipment Management</h1><span>Create and update freight tracking for managed batches.</span></div>
          <div className="admin-products-header__actions">
            <button type="button" className="admin-products-header__button" onClick={openNew}>New Shipment Track</button>
            <button type="button" className="admin-products-header__button admin-products-header__button--ghost" onClick={() => { setFeeModalOpen(true); setTrackModalOpen(false); setError(""); setFeePreview(null); setFeePreviewPage(1); }} disabled={productsLoading}>Update Shipping Fee</button>
          </div>
        </header>

        {error ? <p className="admin-shipment-modal__error">{error}</p> : null}

        <section className="admin-products-summary">
          <SummaryCard title="Active Tracks" value={activeTracks.length} note="Tracks currently moving through fulfillment." />
          <SummaryCard title="Air Freight" value={airTracks.length} note="Managed Air freight tracks." />
          <SummaryCard title="Sea Freight" value={seaTracks.length} note="Managed Sea freight tracks." />
          <SummaryCard title="Completed" value={completedTracks.length} note="Tracks marked delivered." />
        </section>

        <section className="admin-products-panel admin-shipment-panel admin-shipment-adjustment-history">
          <div className="admin-shipment-panel__heading"><div><p>Audited changes</p><h2>Shipping fee adjustment history</h2></div><span>{feeHistoryLoading ? "Loading..." : feeHistoryError ? "Unavailable" : `${feeHistory.length} record${feeHistory.length === 1 ? "" : "s"} on this page`}</span></div>
          <div className="admin-shipment-history-filters" aria-label="Shipping adjustment history filters">
            <label><span>Product search</span><input value={feeHistoryFilters.search} onChange={(event) => { setFeeHistoryPage(1); setFeeHistoryFilters((current) => ({ ...current, search: event.target.value })); }} placeholder="Search product" /></label>
            <label><span>From</span><input type="date" value={feeHistoryFilters.from} onChange={(event) => { setFeeHistoryPage(1); setFeeHistoryFilters((current) => ({ ...current, from: event.target.value })); }} /></label>
            <label><span>To</span><input type="date" value={feeHistoryFilters.to} onChange={(event) => { setFeeHistoryPage(1); setFeeHistoryFilters((current) => ({ ...current, to: event.target.value })); }} /></label>
            <label><span>Adjustment type</span><select value={feeHistoryFilters.type} onChange={(event) => { setFeeHistoryPage(1); setFeeHistoryFilters((current) => ({ ...current, type: event.target.value })); }}><option value="">All types</option><option value="increase">Increases</option><option value="decrease">Decreases</option></select></label>
            <label><span>Notification</span><select value={feeHistoryFilters.notificationStatus} onChange={(event) => { setFeeHistoryPage(1); setFeeHistoryFilters((current) => ({ ...current, notificationStatus: event.target.value })); }}><option value="">All statuses</option>{["pending", "queued", "processing", "sent", "failed", "skipped", "manual_review"].map((status) => <option key={status} value={status}>{status === "manual_review" ? "Manual review" : status[0].toUpperCase() + status.slice(1)}</option>)}</select></label>
          </div>
          {feeRecoveryFeedback && <p className="admin-shipment-history__feedback" role="status">{feeRecoveryFeedback}</p>}
          {feeHistoryLoading ? <div className="admin-products-empty"><p>Loading adjustment history...</p><span>Checking the audited shipping fee changes.</span></div> : feeHistoryError ? <div className="admin-products-empty admin-shipment-empty--error"><p>Unable to load shipping adjustment history.</p><span>{feeHistoryError}</span><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => void refresh()}>Retry</button></div> : feeHistory.length ? <>
            <div className="admin-shipment-history-table-wrap"><table className="admin-shipment-history-table"><thead><tr><th>Product</th><th>Fee change</th><th>Orders</th><th>Additional due</th><th>Credit</th><th>Notifications</th><th>Adjusted</th><th>Administrator</th><th aria-label="Actions" /></tr></thead><tbody>{feeHistory.map((entry) => { const increase = Number(entry.new_shipping_fee || 0) >= Number(entry.old_shipping_fee || 0); const recoverable = notificationCount(entry.notification_summary, "pending") + notificationCount(entry.notification_summary, "failed") + notificationCount(entry.notification_summary, "skipped") > 0; return <tr key={entry.id}><td><strong>{entry.product_name}</strong><small>{entry.status === "noop" ? "No change" : increase ? "Increased" : "Decreased"}</small></td><td><span>{formatGhs(entry.old_shipping_fee)} -&gt; {formatGhs(entry.new_shipping_fee)}</span><small className={increase ? "admin-shipment-history__positive" : "admin-shipment-history__credit"}>{increase ? "+" : "-"}{formatGhs(Math.abs(Number(entry.new_shipping_fee || 0) - Number(entry.old_shipping_fee || 0)))}</small></td><td><strong>{entry.affected_orders_count || 0}</strong><small>{entry.affected_order_items || 0} item{entry.affected_order_items === 1 ? "" : "s"}</small></td><td>{formatGhs(entry.total_additional_shipping)}</td><td>{formatGhs(Number(entry.total_credit_issued_minor || 0) / 100)}</td><td><span className="admin-shipment-history__status-summary">{formatNotificationSummary(entry.notification_summary)}</span><small>{entry.notification_total || 0} total</small></td><td>{formatShortDate(entry.created_at)}</td><td>{entry.administrator_name || "Unknown administrator"}</td><td><div className="admin-shipment-history__actions"><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => void openFeeHistoryDetails(entry)}>View details</button>{recoverable ? <button type="button" className="admin-products-action admin-products-action--edit" onClick={() => void recoverAdjustmentNotifications(entry.id)} disabled={recoveringAdjustmentId === entry.id}>{recoveringAdjustmentId === entry.id ? "Recovering..." : "Recover all"}</button> : null}</div></td></tr>; })}</tbody></table></div>
            <div className="admin-shipment-history-pagination"><span>Page {feeHistoryPage} of {feeHistoryTotalPages}</span><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => setFeeHistoryPage((page) => Math.max(1, page - 1))} disabled={feeHistoryPage <= 1}>Previous</button><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => setFeeHistoryPage((page) => Math.min(feeHistoryTotalPages, page + 1))} disabled={feeHistoryPage >= feeHistoryTotalPages}>Next</button></div>
          </> : <div className="admin-products-empty"><p>No shipping fee adjustments recorded.</p><span>Completed previews and adjustments will appear here.</span></div>}
        </section>

        {selectedFeeHistory ? <div className="admin-shipment-history-modal" role="dialog" aria-modal="true" aria-label="Shipping fee adjustment details"><button type="button" className="admin-shipment-modal__scrim" onClick={() => setSelectedFeeHistory(null)} aria-label="Close adjustment details" /><aside className="admin-shipment-history-modal__panel"><header className="admin-shipment-modal__header"><div><p>Audited change</p><h2>{selectedFeeHistory.product_name}</h2><span>{formatGhs(selectedFeeHistory.old_shipping_fee)} -&gt; {formatGhs(selectedFeeHistory.new_shipping_fee)} - {formatShortDate(selectedFeeHistory.created_at)}</span></div><button type="button" className="admin-shipment-modal__close" onClick={() => setSelectedFeeHistory(null)}>Close</button></header><div className="admin-shipment-history-modal__content">{feeHistoryDetailsLoading ? <div className="admin-products-empty"><p>Loading affected orders...</p></div> : feeHistoryDetailsError ? <div className="admin-products-empty admin-shipment-empty--error"><p>Unable to load adjustment details.</p><span>{feeHistoryDetailsError}</span></div> : <><div className="admin-shipment-history-detail-summary"><div><span>Adjustment</span><strong>{Number(selectedFeeHistory.new_shipping_fee || 0) >= Number(selectedFeeHistory.old_shipping_fee || 0) ? "Increase" : "Decrease"}</strong></div><div><span>Orders</span><strong>{detailOrders.length}</strong></div><div><span>Additional due</span><strong>{formatGhs(detailOrders.reduce((sum, order) => sum + Number(order.outstanding_balance || 0), 0))}</strong></div><div><span>Credit generated</span><strong>{formatGhs(detailOrders.reduce((sum, order) => sum + Number(order.credit_generated || 0), 0))}</strong></div></div><div className="admin-shipment-history-detail-notifications"><strong>Notification status</strong>{["pending", "queued", "processing", "sent", "failed", "skipped", "manual_review"].map((status) => <span key={status} className={notificationCount(selectedFeeHistory.notification_summary, status) ? "is-present" : ""}>{status}: {notificationCount(selectedFeeHistory.notification_summary, status)}</span>)}</div><div className="admin-shipment-history-detail-filters"><label><span>Search orders</span><input value={feeHistoryDetailSearch} onChange={(event) => { setFeeHistoryDetailPage(1); setFeeHistoryDetailSearch(event.target.value); }} placeholder="Order reference or customer" /></label><label><span>Notification status</span><select value={feeHistoryDetailStatus} onChange={(event) => { setFeeHistoryDetailPage(1); setFeeHistoryDetailStatus(event.target.value); }}><option value="">All statuses</option>{["pending", "queued", "processing", "sent", "failed", "skipped", "manual_review"].map((status) => <option key={status} value={status}>{status === "manual_review" ? "Manual review" : status[0].toUpperCase() + status.slice(1)}</option>)}</select></label></div><div className="admin-shipment-history-detail-table-wrap"><table className="admin-shipment-history-table admin-shipment-history-detail-table"><thead><tr><th>Order</th><th>Customer</th><th>Type</th><th>Previous fee</th><th>Updated fee</th><th>Paid</th><th>Outstanding</th><th>Credit</th><th>Status</th></tr></thead><tbody>{visibleDetailOrders.map((order) => <tr key={`${order.order_id}-${order.notification_status}`}><td>{order.order_reference}</td><td>{order.customer_name}</td><td>{order.customer_type}</td><td>{formatGhs(order.previous_shipping_fee)}</td><td>{formatGhs(order.updated_shipping_fee)}</td><td>{formatGhs(order.amount_paid)}</td><td>{formatGhs(order.outstanding_balance)}</td><td>{formatGhs(order.credit_generated)}</td><td><span className="admin-shipment-history__status-summary">{order.notification_status}</span>{order.notification_reason ? <small>{order.notification_reason}</small> : null}{order.notification_attempts != null ? <small>Attempts: {order.notification_attempts}/{order.notification_max_attempts ?? "—"}</small> : null}</td></tr>)}</tbody></table></div><div className="admin-shipment-history-pagination"><span>Orders {filteredDetailOrders.length ? (feeHistoryDetailPage - 1) * detailPageSize + 1 : 0}-{Math.min(feeHistoryDetailPage * detailPageSize, filteredDetailOrders.length)} of {filteredDetailOrders.length} · Page {feeHistoryDetailPage} of {detailPageCount}</span><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => setFeeHistoryDetailPage((page) => Math.max(1, page - 1))} disabled={feeHistoryDetailPage <= 1}>Previous</button><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => setFeeHistoryDetailPage((page) => Math.min(detailPageCount, page + 1))} disabled={feeHistoryDetailPage >= detailPageCount}>Next</button></div></>}</div><footer className="admin-shipment-history-modal__footer">{feeRecoveryFeedback && <p className="admin-shipment-history__feedback" role="status">{feeRecoveryFeedback}</p>}{!feeHistoryDetailsLoading && !feeHistoryDetailsError && (selectedFeeHistory.notification_summary?.pending || selectedFeeHistory.notification_summary?.failed || selectedFeeHistory.notification_summary?.skipped) ? <button type="button" className="admin-products-action admin-products-action--edit" onClick={() => void recoverAdjustmentNotifications(selectedFeeHistory.id)} disabled={recoveringAdjustmentId === selectedFeeHistory.id}>{recoveringAdjustmentId === selectedFeeHistory.id ? "Recovering..." : "Recover All Eligible Notices"}</button> : null}<button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={() => setSelectedFeeHistory(null)}>Close</button></footer></aside></div> : null}

        <section className="admin-products-panel admin-shipment-panel">
          <div className="admin-shipment-panel__heading"><div><p>Managed tracking</p><h2>Existing tracks</h2></div><span>{loading ? "Loading..." : `${tracks.length} track${tracks.length === 1 ? "" : "s"}`}</span></div>
          {loading ? <div className="admin-products-empty"><h2>Loading shipment tracks...</h2><p>We are checking the managed shipment records.</p></div> : trackLoadError ? <div className="admin-products-empty admin-shipment-empty--error"><h2>Unable to load shipment tracks.</h2><p>{trackLoadError}</p><p>Apply the shipment tracking migration in Supabase, then try again.</p></div> : tracks.length > 0 ? <div className="admin-shipment-cards">{tracks.map((track) => <TrackRow key={track.id} track={track} onView={() => setSelectedTrack(track)} onEdit={() => openEdit(track)} onManage={() => openManageStages(track)} onDelete={() => handleDeleteTrack(track)} onStageSelect={handleStageSelect} saving={savingStages && savingTrackId === track.id} />)}</div> : <div className="admin-products-empty"><h2>No shipment tracks yet.</h2><p>Create an Air or Sea track for any managed batch, even before orders exist.</p></div>}
        </section>
      </section>

      {trackModalOpen ? (
        <div className="admin-shipment-modal" role="dialog" aria-modal="true" aria-label="Shipment track editor">
          <button type="button" className="admin-shipment-modal__scrim" onClick={closeDialogs} aria-label="Close shipment editor" />
          <aside className="admin-shipment-modal__panel">
            <header className="admin-shipment-modal__header"><div><p>Shipment tracking</p><h2>{trackDraft.id ? "Update shipment track" : "New shipment track"}</h2><span>Tracks can be created before customer orders exist.</span></div><button type="button" className="admin-shipment-modal__close" onClick={closeDialogs}>Close</button></header>
            <form className="admin-shipment-modal__form" onSubmit={handleSaveTrack}>
              <div className="admin-shipment-modal__grid">
                <label className="admin-shipment-modal__field"><span>Managed Batch</span><select value={trackDraft.batchId} onChange={(event) => handleTrackChange("batchId", event.target.value)} required><option value="">Select batch</option>{batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.batchNumber}{batch.title ? ` - ${batch.title}` : ""}</option>)}</select></label>
                <label className="admin-shipment-modal__field"><span>Freight Type</span><select value={trackDraft.freightType} onChange={(event) => { const freightType = event.target.value; handleTrackChange("freightType", freightType); handleTrackChange("currentStep", 0); handleTrackChange("currentStatus", "preparing"); }}><option value="air">Air Freight</option><option value="sea">Sea Freight</option><option value="both">Both</option></select></label>
              </div>
              <div className="admin-shipment-modal__grid">
                <label className="admin-shipment-modal__field"><span>Headline</span><input value={trackDraft.headline} onChange={(event) => handleTrackChange("headline", event.target.value)} placeholder="Shipment headline" /></label>
                <div className="admin-shipment-modal__field"><span>Current Stage</span><strong className="admin-shipment-modal__readonly-value">{trackDraft.currentStatus === "delivered" ? "Delivered" : trackDraft.currentStatus.replaceAll("_", " ")}</strong><small className="admin-shipment-modal__hint">Use the clickable timeline or Manage Stages to update progress. Delivery requires a completed <code>delivered</code> stage.</small></div>
              </div>
              <div className="admin-shipment-modal__grid">
                <label className="admin-shipment-modal__field"><span>Estimated Departure</span><input type="date" value={String(trackDraft.estimatedDeparture ?? "").slice(0, 10)} onChange={(event) => handleTrackChange("estimatedDeparture", event.target.value)} /></label>
                <label className="admin-shipment-modal__field"><span>Estimated Arrival</span><input type="date" value={String(trackDraft.estimatedArrival ?? "").slice(0, 10)} onChange={(event) => handleTrackChange("estimatedArrival", event.target.value)} /></label>
              </div>
              <label className="admin-shipment-modal__field"><span>Announcement / Note</span><textarea value={trackDraft.announcement} onChange={(event) => handleTrackChange("announcement", event.target.value)} placeholder="Add a short customer-facing shipment note." /></label>
              <div className="admin-shipment-modal__actions"><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={closeDialogs}>Cancel</button><button type="submit" className="admin-shipment-modal__button admin-shipment-modal__button--primary" disabled={saving}>{saving ? "Saving..." : "Save Tracking"}</button></div>
            </form>
          </aside>
        </div>
      ) : null}

      {stageTrack ? (
        <div className="admin-shipment-modal" role="dialog" aria-modal="true" aria-label="Manage shipment stages">
          <button type="button" className="admin-shipment-modal__scrim" onClick={closeDialogs} aria-label="Close stage manager" />
          <aside className="admin-shipment-modal__panel admin-shipment-stages-modal__panel">
            <header className="admin-shipment-modal__header"><div><p>{stageTrack.shippingMethodLabel}</p><h2>Manage Stages</h2><span>{stageTrack.batchNumber || "Shipment track"} · {stageDraft.length} stage{stageDraft.length === 1 ? "" : "s"}</span></div><button type="button" className="admin-shipment-modal__close" onClick={closeDialogs}>Close</button></header>
            <form className="admin-shipment-modal__form" onSubmit={handleSaveStages}>
              <div className="admin-shipment-stages__toolbar"><div className="admin-shipment-stages__toolbar-actions"><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={addStage}>Add Stage</button><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={addDeliveryStage}>Add Delivery Confirmation</button></div><span>Complete stages in order. Delivery is confirmed only when the <code>delivered</code> stage is completed.</span></div>
              <div className="admin-shipment-stages">
                {stageDraft.map((stage, index) => (
                  <div className="admin-shipment-stage-editor" key={stage.id || stage.key || `stage-${index}`}>
                    <div className="admin-shipment-stage-editor__top"><strong>Stage {index + 1}</strong><label className="admin-shipment-stage-editor__check"><input type="checkbox" checked={Boolean(stage.isCompleted)} onChange={(event) => setStageCompleted(index, event.target.checked)} /> Completed</label><span className={stage.isCompleted ? "admin-shipment-stage-editor__status admin-shipment-stage-editor__status--complete" : "admin-shipment-stage-editor__status"}>{stage.isCompleted ? "Complete" : "Pending"}</span></div>
                    <div className="admin-shipment-stage-editor__grid">
                      <label className="admin-shipment-modal__field"><span>Stage name</span><input value={stage.label} onChange={(event) => updateStage(stage.id || stage.key, "label", event.target.value)} required /></label>
                      <label className="admin-shipment-modal__field"><span>Stable stage key</span><input value={stage.key || ""} onChange={(event) => updateStage(stage.id || stage.key, "key", event.target.value)} pattern="[A-Za-z0-9_-]+" required /></label>
                      <label className="admin-shipment-modal__field"><span>Completion date</span><input type="date" value={stage.completedAt || ""} disabled={!stage.isCompleted} onChange={(event) => updateStage(stage.id || stage.key, "completedAt", event.target.value)} /></label>
                    </div>
                    <label className="admin-shipment-modal__field"><span>Description</span><textarea value={stage.description || ""} onChange={(event) => updateStage(stage.id || stage.key, "description", event.target.value)} placeholder="What should the customer know about this stage?" /></label>
                    <div className="admin-shipment-stage-editor__actions"><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => moveStage(index, -1)} disabled={index === 0}>Up</button><button type="button" className="admin-products-action admin-products-action--edit" onClick={() => moveStage(index, 1)} disabled={index === stageDraft.length - 1}>Down</button><button type="button" className="admin-products-action admin-products-action--delete" onClick={() => removeStage(stage, index)}>Delete</button></div>
                  </div>
                ))}
              </div>
              <div className="admin-shipment-modal__actions"><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={closeDialogs}>Cancel</button><button type="submit" className="admin-shipment-modal__button admin-shipment-modal__button--primary" disabled={savingStages}>{savingStages ? "Saving..." : "Save Stages"}</button></div>
            </form>
          </aside>
        </div>
      ) : null}

      {selectedTrack ? (
        <div className="admin-shipment-modal" role="dialog" aria-modal="true" aria-label="Shipment track details">
          <button type="button" className="admin-shipment-modal__scrim" onClick={closeDialogs} aria-label="Close shipment details" />
          <aside className="admin-shipment-modal__panel">
            <header className="admin-shipment-modal__header"><div><p>{selectedTrack.shippingMethodLabel}</p><h2>{selectedTrack.batchNumber}</h2><span>{selectedTrack.headline || selectedTrack.stepLabel}</span></div><button type="button" className="admin-shipment-modal__close" onClick={closeDialogs}>Close</button></header>
            <ShipmentTrack stepStates={selectedTrack.stepStates} />
            <div className="admin-shipment-modal__stage-list">{(selectedTrack.stages ?? []).map((stage) => <div key={stage.id || stage.key} className="admin-shipment-modal__stage-item"><div><strong>{stage.label}</strong><span>{stage.description || "No stage description"}</span></div><em>{stage.isCompleted ? `Completed${stage.completedAt ? ` · ${formatShortDate(stage.completedAt)}` : ""}` : "Pending"}</em></div>)}</div>
            <div className="admin-shipment-modal__details"><div><span>Status</span><strong>{selectedTrack.currentStatusLabel}</strong></div><div><span>Announcement</span><strong>{selectedTrack.announcement || "No announcement"}</strong></div><div><span>Departure</span><strong>{formatShortDate(selectedTrack.estimatedDeparture)}</strong></div><div><span>Arrival</span><strong>{formatShortDate(selectedTrack.estimatedArrival)}</strong></div><div><span>Last updated</span><strong>{formatShortDate(selectedTrack.updatedAt)}</strong></div></div>
            <div className="admin-shipment-modal__actions"><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--primary" onClick={() => openEdit(selectedTrack)}>Edit Track</button></div>
          </aside>
        </div>
      ) : null}

      {feeModalOpen ? (
        <div className="admin-shipment-modal" role="dialog" aria-modal="true" aria-label="Shipping fee editor">
          <button type="button" className="admin-shipment-modal__scrim" onClick={closeDialogs} aria-label="Close shipping fee editor" />
          <aside className="admin-shipment-modal__panel admin-shipment-fee-modal__panel">
            <header className="admin-shipment-modal__header admin-shipment-fee-modal__header"><div><p>Catalog operations</p><h2>Update Shipping Fee</h2><span>Preview eligible open-batch orders before applying the audited adjustment.</span></div><button type="button" className="admin-shipment-modal__close" onClick={closeDialogs}>Close</button></header>
            <form className="admin-shipment-modal__form admin-shipment-fee-modal__form" onSubmit={handlePreviewFee}>
              <div className="admin-shipment-modal__grid admin-shipment-fee-modal__fields">
                <label className="admin-shipment-modal__field"><span>Search product</span><input value={feeSearch} onChange={(event) => setFeeSearch(event.target.value)} placeholder="Name, slug, or UUID" /></label>
                <label className="admin-shipment-modal__field"><span>Product</span><select value={feeDraft.productId} onChange={(event) => { setFeeDraft((current) => ({ ...current, productId: event.target.value })); setFeePreview(null); setFeePreviewPage(1); }}><option value="">Select a product</option>{filteredFeeProducts.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.slug})</option>)}</select></label>
                <label className="admin-shipment-modal__field"><span>Current shipping fee</span><input className="admin-shipment-fee-modal__readonly" value={selectedFeeProduct?.shippingFee == null ? "Pending" : `GHS ${Number(selectedFeeProduct.shippingFee).toFixed(2)}`} readOnly /></label>
                <label className="admin-shipment-modal__field"><span>New shipping fee (GHS)</span><input type="number" min="0" step="0.01" value={feeDraft.newShippingFee} onChange={(event) => { setFeeDraft((current) => ({ ...current, newShippingFee: event.target.value })); setFeePreview(null); setFeePreviewPage(1); }} placeholder="0.00" /></label>
              </div>
              {error ? <p className="admin-shipment-modal__error" role="alert">{error}</p> : null}
              {feePreview ? <div className="admin-shipment-adjustment-preview">
                <div className="admin-shipment-fee-summary"><div><span>Old fee</span><strong>GHS {Number(feePreview.currentShippingFee || 0).toFixed(2)}</strong></div><div><span>New fee</span><strong>GHS {Number(feePreview.newShippingFee || 0).toFixed(2)}</strong></div><div><span>Difference</span><strong>{Number(feePreview.newShippingFee || 0) >= Number(feePreview.currentShippingFee || 0) ? "+" : "-"}GHS {Math.abs(Number(feePreview.newShippingFee || 0) - Number(feePreview.currentShippingFee || 0)).toFixed(2)}</strong></div></div>
                <div className="admin-shipment-fee-summary admin-shipment-fee-summary--secondary"><div><span>eligible order items</span><strong>{previewOrders.length}</strong></div><div><span>Additional balance</span><strong>GHS {previewOrders.reduce((sum, row) => sum + Number(row.additionalDue || 0), 0).toFixed(2)}</strong></div><div><span>Credit generated</span><strong>GHS {(previewOrders.reduce((sum, row) => sum + Number(row.creditIssuedMinor || 0), 0) / 100).toFixed(2)}</strong></div></div>
                <div className="admin-shipment-fee-table-wrap"><table className="admin-shipment-fee-table"><thead><tr><th>Order</th><th>Previous balance</th><th>Updated balance</th><th>Credit generated</th></tr></thead><tbody>{visiblePreviewOrders.map((row) => <tr key={row.orderItemId}><td>{row.orderNumber || row.orderId}</td><td>GHS {Math.max(Number(row.oldLineShipping || 0) - Number(row.cashPaid || 0), 0).toFixed(2)}</td><td><span>GHS {Math.max(Number(row.newLineShipping ?? row.additionalDue ?? 0) - Number(row.cashPaid || 0), 0).toFixed(2)}</span><small>due GHS {Number(row.additionalDue || 0).toFixed(2)}</small></td><td>GHS {(Number(row.creditIssuedMinor || 0) / 100).toFixed(2)}</td></tr>)}</tbody></table></div>
                {previewPageCount > 1 ? <div className="admin-shipment-fee-pagination"><span>Page {feePreviewPage} of {previewPageCount}</span><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={() => setFeePreviewPage((page) => Math.max(1, page - 1))} disabled={feePreviewPage === 1}>Previous</button><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={() => setFeePreviewPage((page) => Math.min(previewPageCount, page + 1))} disabled={feePreviewPage === previewPageCount}>Next</button></div> : null}
                {previewExcluded.length ? <details className="admin-shipment-fee-excluded"><summary>{previewExcluded.length} excluded order{previewExcluded.length === 1 ? "" : "s"}</summary>{previewExcluded.map((row, index) => <div key={row.orderId || index}><span>{row.orderNumber || row.orderId}</span><small>{row.reason || "Not eligible"}</small></div>)}</details> : null}
              </div> : null}
              <div className="admin-shipment-modal__actions"><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={closeDialogs}>Cancel</button>{feePreview ? <><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--ghost" onClick={() => { setFeePreview(null); setFeePreviewPage(1); }} disabled={savingFee}>Back</button><button type="button" className="admin-shipment-modal__button admin-shipment-modal__button--primary" onClick={handleApplyFee} disabled={savingFee}>{savingFee ? "Applying..." : "Confirm Update Fee"}</button></> : <button type="submit" className="admin-shipment-modal__button admin-shipment-modal__button--primary" disabled={feePreviewLoading}>{feePreviewLoading ? "Previewing..." : "Preview Adjustment"}</button>}</div>
            </form>
          </aside>
        </div>
      ) : null}
    </main>
  );
}

export default ShipmentPage;
