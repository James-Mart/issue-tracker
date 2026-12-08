import { describe, expect, it } from "vitest";
import { rewriteSdkShellBinding } from "./sdk-shell-host-binding.js";

const BUILDS = [
  `const p=e.overrideShellExecutor??(!0===e.suppressDefaultShellExecutor?void 0:new WD(this.permissionsService,u,this.ignoreService,this.pendingDecisionStore));` +
    `this.register(PM,nv({execute:async(e,t,r)=>{try{return await this.backgroundShellExecutor.execute(e,t,r)}finally{d()}}},void 0,this.shellRedeliveryCaches.backgroundShell));` +
    `this.register(re,nv(this.shellStreamExecutor,void 0,this.shellRedeliveryCaches.shellStream));`,
  `const p=e.overrideShellExecutor??(!0===e.suppressDefaultShellExecutor?void 0:new GD(this.permissionsService,u,this.ignoreService,this.pendingDecisionStore));` +
    `this.register(IM,sv({execute:async(e,t,r)=>{try{return await this.backgroundShellExecutor.execute(e,t,r)}finally{d()}}},void 0,this.shellRedeliveryCaches.backgroundShell));` +
    `this.register(re,sv(this.shellStreamExecutor,void 0,this.shellRedeliveryCaches.shellStream));`,
  `let f=e.overrideShellExecutor??(e.suppressDefaultShellExecutor===!0?void 0:new Tft(this.permissionsService,c,this.ignoreService,this.pendingDecisionStore));` +
    `this.register(ZS,_s({execute:async(j,re,me)=>{try{return await this.backgroundShellExecutor.execute(j,re,me)}finally{l()}}},void 0,this.shellRedeliveryCaches.backgroundShell));` +
    `this.register(yc,rPr(this.shellStreamExecutor,void 0,this.shellRedeliveryCaches.shellStream));`,
];

describe("rewriteSdkShellBinding", () => {
  it("passes the SDK shell into the registered executor and still builds it when unset", () => {
    for (const source of BUILDS) {
      const rewritten = rewriteSdkShellBinding(source);
      expect(rewritten).toBeDefined();
      expect(rewritten).toContain("function hostShellBound(user,hostShell)");
      expect(rewritten).toContain("user.execute(...n,hostShell)");
      expect(rewritten).not.toContain("e.overrideShellExecutor??");
      new Function(rewritten!);
      expect(rewriteSdkShellBinding(rewritten!)).toBeUndefined();
    }
  });
});
