import {expect,it} from "vitest";
import {dmcRate,matchesGroup,packageTotal,singleExtra,type DmcRate} from "./dmcPackage";
import {calculateNetGroupPricing} from "./netGroupPricing";

const rate:DmcRate={reference:"Example 32",coverage:"Coach, hotel and admissions",tour:"tour",
  currency:"EUR",start:"2027-09-02",end:"2027-09-13",paying:20,complimentary:2,free:1,
  basis:"PILGRIM",net:"100.01",extra:"15",single:"45"};
it("charges the extra complimentary pilgrim and recovers costs from payers only",()=>{
  const r=dmcRate.parse(rate);
  expect(packageTotal(r)).toBe(2115.21);
  const costs=calculateNetGroupPricing({payingPassengers:20,freePassengers:2,hotelSinglePerPayingPax:singleExtra([{dmc:r}]),
    hotelDoubleTwinPerPayingPax:0,hotelTriplePerPayingPax:0,groupOperationalCost:packageTotal(r)+100,otherPerPersonCost:0,epochMarkupPercent:0});
  expect(costs.costPerPayingPax.doubleTwin).toBe(110.76);
  expect(costs.costPerPayingPax.single).toBe(155.76);
});
it("takes a group rate only once",()=>{
  expect(packageTotal(dmcRate.parse({...rate,free:0,basis:"GROUP",net:"10000",extra:"0"}))).toBe(10000);
});
it.each([{free:3},{net:"0"},{single:""},{net:"-1"},{extra:"1.234"},{paying:0},{end:"2027-08-30"},{coverage:""}])("blocks invalid package input %#",patch=>{
  expect(dmcRate.safeParse({...rate,...patch}).success).toBe(false);
});
it.each([{tour:"other"},{paying:25},{currency:"USD"},{complimentary:3},{start:"2027-09-01"},{end:"2027-09-15"}])("requires review when context changes %#",patch=>{
  expect(matchesGroup(rate,{...rate,...patch})).toBe(false);
});
it("leaves direct supplier costs alone",()=>expect(singleExtra([{},{}])).toBe(0));
