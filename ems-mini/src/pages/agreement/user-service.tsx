/**
 * 用户服务协议 — 配合《微信小程序平台运营规范》3.4 章节合规要求
 */

import { View, Text } from "@tarojs/components";
import "./agreement.scss";

const UPDATED_AT = "2026-05-03";

export default function UserServicePage() {
  return (
    <View className="agreement-page">
      <Text className="title">本乐宇宙小程序 用户服务协议</Text>
      <Text className="meta">更新日期：{UPDATED_AT}　生效日期：{UPDATED_AT}</Text>

      <View className="section">
        <Text className="hint">
          欢迎使用本乐宇宙小程序（下称"本服务"）。本服务由本乐戏剧教育机构提供，仅
          面向已注册家长与本机构员工使用。请您在使用前仔细阅读并充分理解本协议内容。
          一旦勾选"我已阅读并同意"，即视为您与我们之间形成具备法律效力的协议。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">一、服务说明</Text>
        <Text className="p">本服务向不同身份用户提供以下功能：</Text>
        <Text className="p"><Text className="b">家长端</Text>：接收孩子考勤、作业、补课等学校通知；查看作业并辅助完成。</Text>
        <Text className="p"><Text className="b">员工端</Text>：处理订单审批、待办任务、教学管理等工作。</Text>
      </View>

      <View className="section">
        <Text className="h2">二、账号与登录</Text>
        <Text className="p">
          1. 您需通过"家长手机号匹配"或"员工账号密码"完成首次绑定。家长手机号必须
          是学校已登记的家长信息；员工账号由学校管理员开通。
        </Text>
        <Text className="p">
          2. 我们不会要求您输入微信账号或密码；任何冒用本机构名义索取微信凭据的行为
          均与本服务无关。
        </Text>
        <Text className="p">
          3. 您应妥善保管账号信息。因您主动泄露密码或允许他人使用您的账号产生的后果
          由您承担。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">三、信息收集与使用</Text>
        <Text className="p">
          本服务对您信息的收集、使用、存储、共享方式详见《隐私政策》。您勾选同意本
          协议即同时同意《隐私政策》。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">四、用户行为规范</Text>
        <Text className="p">您不得利用本服务从事以下行为：</Text>
        <Text className="p">1. 上传、传播违反法律法规的信息；</Text>
        <Text className="p">2. 干扰本服务正常运行或破坏其他用户账号；</Text>
        <Text className="p">3. 通过非正常手段获取或泄露他人个人信息；</Text>
        <Text className="p">4. 用于学校教务场景以外的商业用途。</Text>
        <Text className="p">
          违反上述任一行为的，我们有权暂停或终止您的账号使用，并追究相应法律责任。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">五、解除与注销</Text>
        <Text className="p">
          1. 您可在小程序"我的"页主动解除微信与账号的绑定关系。
        </Text>
        <Text className="p">
          2. 您可申请注销账号。注销后，我们将在 7 个工作日内删除您的微信绑定信息及
          手机号关联记录。涉及学校教务存档的历史业务数据（如出勤记录）出于学籍合
          规需要保留至学生离校。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">六、协议变更</Text>
        <Text className="p">
          我们可能根据法律或业务需要更新本协议。变更将在小程序内提前公告。您继续
          使用即视为接受新版协议；不同意时请停止使用并联系我们注销。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">七、争议解决</Text>
        <Text className="p">
          本协议适用中华人民共和国法律。因本协议产生的争议，双方应协商解决；协商
          不成的，应提交本机构所在地有管辖权的人民法院诉讼解决。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">八、联系方式</Text>
        <Text className="p">机构名称：本乐戏剧教育</Text>
        <Text className="p">联系方式：可在校区前台或致电学校老师反馈</Text>
      </View>
    </View>
  );
}
