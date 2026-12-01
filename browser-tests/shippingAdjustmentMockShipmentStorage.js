import { useMemo } from "react";

export const SHIPMENT_STEPS = [];

export function useShipmentBatches() {
  return { primaryShipment: null, batches: [] };
}

function syntheticTrack(id, batchNumber, freightType, status, progressPercent) {
  return {
    id,
    batchNumber,
    shippingMethodLabel: freightType === "sea" ? "Sea Freight" : "Air Freight",
    currentStatus: status,
    currentStatusLabel: status === "delivered" ? "Delivered" : "In transit",
    progressPercent,
    orderCount: freightType === "sea" ? 2 : 1,
    stepLabel: status === "delivered" ? "Delivered" : "Items depart from China port",
    stepStates: [
      { key: "confirmed", label: "Orders confirmed", state: "done" },
      { key: "packed", label: "Orders packed for shipment", state: "done" },
      { key: "departed", label: "Items depart from China port", state: progressPercent > 50 ? "active" : "pending" },
    ],
    orders: [],
    items: [],
  };
}

export function useCustomerShipmentTracks() {
  const caseName = new URLSearchParams(window.location.search).get("case");
  return useMemo(() => {
    if (caseName === "unauthorized" || caseName === "no-tracking") {
      return { loading: false, error: "", tracks: [], refresh: () => {} };
    }
    const tracks = [syntheticTrack("track-air", "BATCH-AIR-001", "air", "in_transit", 50)];
    if (caseName === "multiple-tracks") {
      tracks.push(syntheticTrack("track-sea", "BATCH-SEA-002", "sea", "delivered", 100));
    }
    return { loading: false, error: "", tracks, refresh: () => {} };
  }, [caseName]);
}

export async function loadAdminShipmentTracks() { return { ok: true, tracks: [] }; }
export async function archiveShipmentTrack() { return { ok: true }; }
export async function saveShipmentTrack() { return { ok: true }; }
export async function saveShipmentTrackStages() { return { ok: true, stages: [] }; }
