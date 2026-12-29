type InventoryLot = {
  _id:any;lotNumber?:string;cost?:number;currentQty?:number;onRouteReservedQty?:number;
  receivedAt?:Date;expirationDate?:Date|null;hasMovement?:boolean;lastMovementAt?:Date|null;
};
export function allocateLotsForPicking(lots:InventoryLot[],quantity:number,inventoryLocation:string){
  if(!Number.isSafeInteger(quantity)||quantity<0)throw new Error("Invalid picked quantity");
  let remaining=quantity;
  const allocations:any[]=[];
  const plan:{lot:InventoryLot;reserved:number;count:number}[]=[];
  const sorted=[...lots].sort((a,b)=>new Date(a.receivedAt??0).getTime()-new Date(b.receivedAt??0).getTime()||String(a._id).localeCompare(String(b._id)));
  for(const lot of sorted){
    if(!remaining)break;
    const current=Number(lot.currentQty??0),reserved=Number(lot.onRouteReservedQty??0);
    if(!Number.isSafeInteger(current)||!Number.isSafeInteger(reserved)||current<0||reserved<0||reserved>current)
      throw new Error(`Invalid quantities for lot ${lot.lotNumber??lot._id}`);
    const count=Math.min(current-reserved,remaining);
    if(!count)continue;
    const unitCost=Number(lot.cost);
    if(lot.cost==null||!Number.isFinite(unitCost)||unitCost<0)throw new Error(`Invalid cost for lot ${lot.lotNumber}`);
    allocations.push({lotId:lot._id,lotNumber:lot.lotNumber??null,quantity:count,unitCost,expirationDate:lot.expirationDate??null,inventoryLocation,lotMatchMethod:"fifo"});
    plan.push({lot,reserved,count});remaining-=count;
  }
  if(remaining)return {allocations:[],remaining};
  const now=new Date();
  for(const {lot,reserved,count} of plan){lot.onRouteReservedQty=reserved+count;lot.hasMovement=true;lot.lastMovementAt=now;}
  return {allocations,remaining};
}
