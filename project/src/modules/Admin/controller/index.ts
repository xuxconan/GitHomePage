/*
 * 反射转发实现说明：公开成员经 Object.defineProperty 动态定义（常量只读/模型可写），
 * 类型面由类体赋值或 IModelExpose 映射提供（使用处可静态点出）；构造器内的 this 别名与 any
 * 是运行时反射的固有形态，无法静态类型化——故本文件局部关闭这两条规则。
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-this-alias */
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