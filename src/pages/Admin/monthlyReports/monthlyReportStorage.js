import { supabase } from "../../../lib/supabaseClient";
import { readAllPages, readByIds } from "../../../shared/pagedReads";

const ORDER_COLUMNS = "id,order_number,user_id,customer_email,customer_name,checkout_group_id,created_at,status,order_type,batch_number,subtotal,shipping_total,total";
const ITEM_COLUMNS = "id,order_id,product_id,product_slug,product_name,quantity,line_subtotal,unit_price,freight_type";
const PAYMENT_COLUMNS = "id,order_id,status,amount,paid_at,created_at";

export function reportMonthBounds(monthKey) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new Error("Select a valid report month.");
  const [year, month] = monthKey.split("-").map(Number);
  return {
    previousStart: new Date(year, month - 2, 1).toISOString(),
    start: new Date(year, month - 1, 1).toISOString(),
    end: new Date(year, month, 1).toISOString(),
  };
}

export async function loadMonthlyReportData(monthKey) {
  try {
    const { previousStart, start, end } = reportMonthBounds(monthKey);
    const [orders, payments, profiles, batches] = await Promise.all([
      // Earlier order identities and checkout groups are needed for returning
      // customers and payments settling older orders. Do not discard them.
      readAllPages(() => supabase.from("orders").select(ORDER_COLUMNS).order("id")),
      readAllPages(() => supabase.from("payments").select(PAYMENT_COLUMNS)
        .or(`and(paid_at.gte.${previousStart},paid_at.lt.${end}),and(paid_at.is.null,created_at.gte.${previousStart},created_at.lt.${end})`)
        .order("id")),
      readAllPages(() => supabase.from("profiles").select("id,full_name,role,created_at").order("id")),
      readAllPages(() => supabase.from("import_batches").select("id,batch_number,status").order("id")),
    ]);
    const orderIds = orders.filter((order) => {
      const timestamp = new Date(order.created_at).getTime();
      return timestamp >= Date.parse(start) && timestamp < Date.parse(end);
    }).map((order) => order.id);
    const orderItems = await readByIds(orderIds, (ids) => supabase.from("order_items")
      .select(ITEM_COLUMNS).in("order_id", ids).order("id"));

    return { ok: true, message: "", data: { orders, orderItems, payments, profiles, batches } };
  } catch (error) {
    return { ok: false, message: error?.message || "Unable to load monthly report data.", data: null };
  }
}
