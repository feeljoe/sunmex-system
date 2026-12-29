// The legacy loader credited truck stock and on-route stock simultaneously,
// without an allocation document. Use the load-request lifecycle instead.
export async function loadRouteInventory(
  _routeId: string,
  _items: {productId:string;quantity:number}[],
): Promise<never> {
  throw new Error("Use a Load Request to load a truck");
}
