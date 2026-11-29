import * as ErrorCodes from "./error-codes";
export { type BusinessErrorCode } from "./error-codes";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  ERROR_MESSAGES = ErrorCodes.ERROR_MESSAGES;
  STATUS_MESSAGES = ErrorCodes.STATUS_MESSAGES;

  constructor() {
    const self: any = this;
    const model: any = {}; // 占位
    const codes: any = ErrorCodes;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const isConst = !!codes[key];
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return isConst ? codes[key] : model[key]; };
      descriptor.set = isConst ? undefined : (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;