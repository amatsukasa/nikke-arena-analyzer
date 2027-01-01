import { generate, type RequestPlan } from "./squadAuto";

self.onmessage=(event:MessageEvent<RequestPlan>)=>{
  self.postMessage(generate(event.data));
};
