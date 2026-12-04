import availability from './generated/availability.json';
import market from './generated/market.json';
import type { Position, Scoring } from './football';
export function appearanceProbability(position:Position,status:string,horizon:number){
  const key=(['questionable','doubtful','out'].includes(status.toLowerCase())?status.toLowerCase():'none') as 'none'|'questionable'|'doubtful'|'out';
  return availability.rates[position][key][Math.min(16,Math.max(0,horizon))].probability;
}
export function marketAdjustment(position:Position,scoring:Scoring,implied:number|null){
  return implied===null?0:Math.max(-market.cap,Math.min(market.cap,market.coefficients[position][scoring]*(implied-market.center)));
}
