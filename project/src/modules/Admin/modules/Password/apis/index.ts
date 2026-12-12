// 修改密码域业务 API（MVC apis 层，D41）：经 transportStub.request 调服务端自助改密命令。
// 免权限点、需登录态（分级②）——改密者与目标恒为同一人（会话即身份）。
import { transportStub } from "../../../stub";

/** 自助修改本人密码（D41）：服务端验证原密码（8024）与新密码策略（8011），散列与密文成对落库（I19），
 *  成功即吊销该账户全部会话（本人需重新登录） */
export function ChangePassword(oldPassword: string, newPassword: string) {
  return transportStub.request<null>("auth.changePassword", { oldPassword, newPassword });
}
