/**
 * 隐私政策 — 对照《微信小程序平台运营规范》3.4 用户隐私和数据安全
 */

import { View, Text } from "@tarojs/components";
import "./agreement.scss";

const UPDATED_AT = "2026-05-03";

export default function PrivacyPolicyPage() {
  return (
    <View className="agreement-page">
      <Text className="title">本乐宇宙小程序 隐私政策</Text>
      <Text className="meta">更新日期：{UPDATED_AT}　生效日期：{UPDATED_AT}</Text>

      <View className="section">
        <Text className="hint">
          本隐私政策（下称"本政策"）说明本乐宇宙小程序（以下简称"我们"）如何收集、
          使用、存储、保护与共享您的信息。在使用本小程序前，请您仔细阅读并充分理解
          本政策内容。如不同意本政策任何条款，请停止使用本小程序。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">一、我们收集哪些信息</Text>
        <Text className="p"><Text className="b">1. 微信账号信息</Text></Text>
        <Text className="p">
          ① 微信 OpenID / UnionID（由微信通过 wx.login 颁发，用于标识您在本小程序中的唯一身份）。
        </Text>
        <Text className="p">
          ② 必要时，您主动输入的微信昵称、头像（仅在您明确点击"获取"按钮后采集）。
        </Text>
        <Text className="p"><Text className="b">2. 家长身份匹配信息</Text></Text>
        <Text className="p">
          手机号码：仅当您选择"家长登录"模式并主动输入时采集。该手机号必须是学校
          已登记的家长手机号，用于在系统已注册的家长档案中匹配您的孩子，从而向您
          推送其学习相关通知。
        </Text>
        <Text className="p"><Text className="b">3. 员工身份匹配信息</Text></Text>
        <Text className="p">
          仅当您选择"员工登录"模式时，由您主动输入登录名与密码用于身份验证。我们
          不会主动获取或诱导您输入微信账号密码。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">二、信息用于什么</Text>
        <Text className="p">1. 匹配并绑定您与系统中已登记的学生家长 / 在职员工身份；</Text>
        <Text className="p">2. 向家长推送其孩子的考勤记录、作业提醒、补课安排等学校通知；</Text>
        <Text className="p">3. 向员工推送订单审批、待办任务等工作消息；</Text>
        <Text className="p">4. 提供作业作答、查看审批等小程序内功能；</Text>
        <Text className="p">5. 在符合法律要求的范围内进行内部统计与服务质量优化。</Text>
        <Text className="p">
          除上述用途外，我们不会将您的信息用于任何其他目的；如确有需要超出本政策
          范围使用，将另行征得您的明确同意。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">三、信息存储与安全</Text>
        <Text className="p">
          1. 您的信息存储在本机构自建服务器（部署于中国大陆）。我们采用 HTTPS 传输、
          数据库访问权限隔离等技术措施保护信息安全。
        </Text>
        <Text className="p">
          2. 数据保留期限：保留至学生在校期间结束或您主动注销账号；超出后将自动删除。
        </Text>
        <Text className="p">
          3. 我们不会私下进行出售、转交、越权披露或泄露任何用户信息。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">四、信息共享</Text>
        <Text className="p">
          我们仅在以下情形下共享您的信息：
        </Text>
        <Text className="p">1. 您事先同意；</Text>
        <Text className="p">2. 法律法规要求或司法、行政机关依法要求；</Text>
        <Text className="p">3. 与微信平台必要交互（如发送订阅消息时向微信传递 OpenID）。</Text>
      </View>

      <View className="section">
        <Text className="h2">五、您的权利</Text>
        <Text className="p">您有权：</Text>
        <Text className="p">1. <Text className="b">查询</Text>：查看我们存储的与您相关的信息；</Text>
        <Text className="p">2. <Text className="b">解绑</Text>：在小程序"我的"页主动解除微信与账号绑定关系；</Text>
        <Text className="p">3. <Text className="b">注销</Text>：在小程序"我的"页申请注销账号，注销后我们将在 7 个工作日内删除相关数据；</Text>
        <Text className="p">4. <Text className="b">投诉</Text>：通过下述联系方式向我们反馈隐私问题。</Text>
      </View>

      <View className="section">
        <Text className="h2">六、未成年人保护</Text>
        <Text className="p">
          本小程序面向学校教务场景。学生本人不通过本小程序登录，所有家长侧操作由
          家长（成年监护人）进行。我们不会主动收集未成年人信息。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">七、政策更新</Text>
        <Text className="p">
          本政策可能随业务调整而更新。重大变更将通过小程序消息或登录页提示告知您，
          并以最新版本在小程序内发布。继续使用即视为您接受变更后的政策。
        </Text>
      </View>

      <View className="section">
        <Text className="h2">八、联系我们</Text>
        <Text className="p">机构名称：本乐戏剧教育</Text>
        <Text className="p">联系方式：可在校区前台或致电学校老师反馈</Text>
      </View>
    </View>
  );
}
