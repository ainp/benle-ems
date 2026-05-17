/**
 * 跟进表单：contactType / intention / progress / detail / result / booked
 */

import { useState } from "react";
import { View, Text, Input, Textarea } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { request } from "../../utils/request";
import "./leads.scss";

const CONTACT_OPTIONS = [
  { value: 1, label: "电话" },
  { value: 2, label: "微信" },
  { value: 3, label: "到访" },
  { value: 4, label: "面谈" },
];

const INTENTION_OPTIONS = [1, 2, 3, 4, 5];

const PROGRESS_OPTIONS = [
  { value: 1, label: "首咨新增" },
  { value: 2, label: "跟进中" },
  { value: 3, label: "已约访" },
  { value: 4, label: "已到访" },
  { value: 5, label: "已成交" },
  { value: 6, label: "无效线索" },
  { value: 7, label: "流失" },
];

export default function FollowUpFormPage() {
  const router = useRouter();
  const leadId = router.params.leadId || "";
  const studentId = router.params.studentId || "";
  const leadCampusId = router.params.leadCampusId || "";
  const studentName = decodeURIComponent(router.params.studentName || "");

  const [contactType, setContactType] = useState<number>(1);
  const [intention, setIntention] = useState<number | undefined>(undefined);
  const [progress, setProgress] = useState<number | undefined>(undefined);
  const [detail, setDetail] = useState("");
  const [result, setResult] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    if (!studentId) {
      Taro.showToast({ title: "缺少 studentId", icon: "none" });
      return;
    }
    if (!detail.trim() && !result.trim()) {
      Taro.showToast({ title: "请填写沟通详情或跟进结果", icon: "none" });
      return;
    }
    setSubmitting(true);
    // P1-7 显式带 leadCampusId（从 detail.tsx URL 传过来），避免 mini route 兜底取 ctx.campusIds[0] 与 lead.campusId 错位
    const res = await request({
      url: "/api/wechat/mini/follow-ups",
      method: "POST",
      data: {
        studentId,
        leadId: leadId || undefined,
        campusId: leadCampusId || undefined,
        contactType,
        intention,
        followUpProgress: progress,
        detail: detail.trim() || undefined,
        result: result.trim() || undefined,
        booked: false,
      },
    });
    setSubmitting(false);
    if (!res.success) {
      Taro.showToast({ title: res.error?.message || "提交失败", icon: "none" });
      return;
    }
    Taro.showToast({ title: "跟进记录已保存", icon: "success" });
    setTimeout(() => Taro.navigateBack(), 500);
  }

  return (
    <View>
      <View className="form-page">
        <View className="form-card">
          <View className="form-item">
            <Text className="form-label">学生</Text>
            <Text>{studentName || "-"}</Text>
          </View>

          <View className="form-item">
            <Text className="form-label">联系方式 *</Text>
            <View className="form-radio-group">
              {CONTACT_OPTIONS.map((opt) => (
                <View
                  key={opt.value}
                  className={`form-radio ${contactType === opt.value ? "active" : ""}`}
                  onClick={() => setContactType(opt.value)}
                >
                  {opt.label}
                </View>
              ))}
            </View>
          </View>

          <View className="form-item">
            <Text className="form-label">意向度</Text>
            <View className="form-radio-group">
              {INTENTION_OPTIONS.map((v) => (
                <View
                  key={v}
                  className={`form-radio ${intention === v ? "active" : ""}`}
                  onClick={() => setIntention(intention === v ? undefined : v)}
                >
                  {"★".repeat(v)}
                </View>
              ))}
            </View>
          </View>

          <View className="form-item">
            <Text className="form-label">跟进阶段</Text>
            <View className="form-radio-group">
              {PROGRESS_OPTIONS.map((opt) => (
                <View
                  key={opt.value}
                  className={`form-radio ${progress === opt.value ? "active" : ""}`}
                  onClick={() => setProgress(progress === opt.value ? undefined : opt.value)}
                >
                  {opt.label}
                </View>
              ))}
            </View>
          </View>

          <View className="form-item">
            <Text className="form-label">沟通详情</Text>
            <Textarea
              className="form-textarea"
              placeholder="本次沟通的关键信息..."
              value={detail}
              onInput={(e) => setDetail(e.detail.value)}
              maxlength={5000}
            />
          </View>

          <View className="form-item">
            <Text className="form-label">跟进结果</Text>
            <Input
              className="form-input"
              placeholder="如：约访下周三上午 10 点"
              value={result}
              onInput={(e) => setResult(e.detail.value)}
              maxlength={500}
            />
          </View>
        </View>
      </View>

      <View className="form-submit-bar">
        <View
          className={`form-submit-btn ${submitting ? "disabled" : ""}`}
          onClick={submitting ? undefined : submit}
        >
          {submitting ? "提交中..." : "保存跟进"}
        </View>
      </View>
    </View>
  );
}
