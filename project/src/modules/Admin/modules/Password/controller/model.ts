// 修改密码域 Model（MVC，对齐 Login/域结构）：reactive 表单态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

type IModelProps = {
  /** 原密码（验证身份） */
  oldPassword: string;
  /** 新密码（策略 6~32 位、不含空白字符，D36/D41） */
  newPassword: string;
  /** 确认新密码（仅客户端一致性校验） */
  confirmPassword: string;
  /** 提交进行中（防重复请求） */
  submitting: boolean;
  /** 表单顶部错误文案（client 预检或服务端业务码 → ERROR_MESSAGES） */
  error: string;
}

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K];
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      oldPassword: "",
      newPassword: "",
      confirmPassword: "",
      submitting: false,
      error: "",
    });
    this.reactive = _reactive;

    const self: any = this;
    Object.getOwnPropertyNames(_reactive).forEach((key) => {
      if (!key) return;
      const exposeKey = key[0].toLocaleUpperCase() + key.slice(1);
      if (exposeKey === key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return _reactive[key]; };
      descriptor.set = (val) => { _reactive[key] = val; }
      Object.defineProperty(self, exposeKey, descriptor)
    });
  }
}

Object.defineProperties(Model, {
  Inst: {
    get() {
      if (Model.inst) return Model.inst;
      Model.inst = new Model() as any;
      return Model.inst;
    }
  }
});

export default Model;
