const references = ["ORD-20261221155711409-CD8ABE9C", "ORD-20261221150016322-6849E384"];
const stages = ["Orders confirmed", "Orders packed for shipment", "Departed China Airport", "Arrived Ghana Airport", "Packed for delivery"];
const track = {
  id: "track-one", batchNumber: "BATCH-AIR-001", shippingMethodLabel: "Air Freight",
  currentStatus: "preparing", currentStatusLabel: "Orders confirmed", headline: "Orders confirmed",
  progressPercent: 0, orderCount: 2,
  stepStates: stages.map((label, index) => ({ key: String(index), label, state: index === 0 ? "active" : "pending" })),
  orders: references.map(orderNumber => ({ orderNumber })),
  items: references.map((_, index) => ({ id: String(index), productName: "Bubble gun with extra-long product description", selectedColor: index ? "Blue" : "Pink", quantity: 1 })),
};
export function useCustomerShipmentTracks() {
  return { loading: false, error: "", tracks: [track] };
}
