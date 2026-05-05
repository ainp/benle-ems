"use client";

/**
 * 通用支付方式选择弹窗（订单支付 + 定金支付）
 * 步骤: 选择支付方式 → 选择子渠道(线下) → 上传凭证 → 提交
 */

import { useState, useRef, useCallback, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Loader2, Upload, X, CreditCard, Smartphone, Landmark, ShieldCheck, QrCode, CheckCircle2 } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { uploadImage } from "@/lib/upload";

// 子渠道定义
const SUB_CHANNELS = [
  { value: "emergency_qr", label: "应急码", icon: QrCode, desc: "银行静态二维码扫码支付" },
  { value: "pos", label: "POS机", icon: CreditCard, desc: "银行POS机刷卡/扫码" },
  { value: "yue_prepay", label: "粤预付", icon: ShieldCheck, desc: "广东省政府监管预付平台" },
  { value: "national_supervise", label: "全国监管平台", icon: Landmark, desc: "全国预付资金监管平台" },
] as const;

type SubChannel = typeof SUB_CHANNELS[number]["value"];

export interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bizType: "order" | "deposit";
  bizId: string;        // orderId 或 depositId
  amount: number;       // 支付金额（分）
  campusId: string;     // 用于加载应急码
  onSuccess: () => void;
}

export function PaymentDialog({ open, onOpenChange, bizType, bizId, amount, campusId, onSuccess }: PaymentDialogProps) {
  // KeepAlive 防护：将 Dialog Portal 渲染到自身容器内而非 document.body
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  // 步骤: "method" → "subchannel" → "proof" (线下) 或 "method" → "wechat_qr"/"alipay_qr" → "pay_success"
  const [step, setStep] = useState<"method" | "subchannel" | "proof" | "wechat_qr" | "alipay_qr" | "pay_success">("method");
  const [payMethod, setPayMethod] = useState<"offline" | "wechat" | "alipay" | null>(null);
  const [subChannel, setSubChannel] = useState<SubChannel | null>(null);
  const [proofImages, setProofImages] = useState<string[]>([]);
  const [proofRemark, setProofRemark] = useState("");
  const [channelOrderNo, setChannelOrderNo] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [campusQrCodes, setCampusQrCodes] = useState<Array<{ id: string; name: string; imageUrl: string }>>([]);
  const [enlargedQr, setEnlargedQr] = useState<{ url: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 在线支付状态（微信/支付宝共用）
  const [qrCodeUrl, setQrCodeUrl] = useState<string | null>(null);
  const [onlinePaymentId, setOnlinePaymentId] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 重置状态
  const reset = useCallback(() => {
    setStep("method");
    setPayMethod(null);
    setSubChannel(null);
    setProofImages([]);
    setProofRemark("");
    setChannelOrderNo("");
    setCampusQrCodes([]);
    setQrCodeUrl(null);
    setOnlinePaymentId(null);
    setQrLoading(false);
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
  }, []);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) reset();
    onOpenChange(nextOpen);
  }

  // 清理轮询定时器
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  // 根据 bizType 获取对应的 API 端点
  const offlineApiUrl = bizType === "deposit" ? "/api/payments/offline-deposit" : "/api/payments/offline";

  // 选择支付方式
  async function handleSelectMethod(method: "offline" | "wechat" | "alipay") {
    setPayMethod(method);
    if (method === "offline") {
      setStep("subchannel");
    } else if (method === "wechat" || method === "alipay") {
      const apiUrl = method === "wechat" ? "/api/payments/wechat" : "/api/payments/alipay";
      const label = method === "wechat" ? "微信" : "支付宝";
      const stepName = method === "wechat" ? "wechat_qr" : "alipay_qr";
      setQrLoading(true);
      setStep(stepName);
      try {
        const bodyPayload = bizType === "deposit"
          ? { depositId: bizId }
          : { orderId: bizId };
        const res = await fetch(apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
        });
        const json = await res.json();
        if (json.success && json.data?.codeUrl) {
          setQrCodeUrl(json.data.codeUrl);
          setOnlinePaymentId(json.data.paymentId);
          startPolling(json.data.paymentId);
        } else {
          toast.error(json.error?.message || `创建${label}支付失败`);
          setStep("method");
        }
      } catch {
        toast.error(`创建${label}支付失败`);
        setStep("method");
      } finally {
        setQrLoading(false);
      }
    }
  }

  // 轮询支付状态（微信/支付宝通用）
  function startPolling(paymentId: string) {
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/payments/${paymentId}/status`);
        const json = await res.json();
        if (json.success && json.data?.status === 10) {
          if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
          setStep("pay_success");
          setTimeout(() => {
            onOpenChange(false);
            onSuccess();
          }, 1500);
        }
      } catch { /* 轮询失败忽略 */ }
    }, 3000);
  }

  // 选择子渠道
  async function handleSelectSubChannel(ch: SubChannel) {
    setSubChannel(ch);
    if (ch === "emergency_qr") {
      try {
        const res = await fetch(`/api/campus-qr-codes?campusId=${campusId}`);
        const json = await res.json();
        if (json.success) {
          setCampusQrCodes((json.data || []).filter((q: { isActive: boolean }) => q.isActive));
        }
      } catch { /* ignore */ }
    }
    setStep("proof");
  }

  // 上传图片
  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const remaining = 10 - proofImages.length;
    if (remaining <= 0) {
      toast.error("最多上传10张凭证");
      return;
    }

    setUploading(true);
    const filesToUpload = Array.from(files).slice(0, remaining);

    for (const file of filesToUpload) {
      try {
        const result = await uploadImage(file, "vouchers/proofs");
        setProofImages((prev) => [...prev, result.url]);
      } catch {
        toast.error(`上传失败: ${file.name}`);
      }
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // 删除已上传图片
  function removeImage(index: number) {
    setProofImages((prev) => prev.filter((_, i) => i !== index));
  }

  // 提交线下支付
  async function handleSubmitOffline() {
    if (!subChannel) return;
    if (proofImages.length === 0) {
      toast.error("请上传至少1张支付凭证");
      return;
    }

    setSubmitting(true);
    try {
      // 根据 bizType 构建请求体
      const bodyPayload = bizType === "deposit"
        ? { depositId: bizId, subChannel, proofImages, proofRemark: proofRemark.trim() || undefined, channelOrderNo: channelOrderNo.trim() || undefined }
        : { orderId: bizId, subChannel, proofImages, proofRemark: proofRemark.trim() || undefined, channelOrderNo: channelOrderNo.trim() || undefined };

      const res = await fetch(offlineApiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("支付凭证已提交，等待财务审核");
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message || "提交失败");
      }
    } catch {
      toast.error("提交失败");
    } finally {
      setSubmitting(false);
    }
  }

  const amountLabel = bizType === "deposit" ? "定金金额" : "订单金额";

  return (
    <>
    <div ref={setPortalContainer} />
    {portalContainer && (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto" container={portalContainer}>
        <DialogHeader>
          <DialogTitle>
            {step === "method" && "选择支付方式"}
            {step === "subchannel" && "选择支付渠道"}
            {step === "proof" && "上传支付凭证"}
            {step === "wechat_qr" && "微信支付"}
            {step === "alipay_qr" && "支付宝支付"}
            {step === "pay_success" && "支付成功"}
          </DialogTitle>
          <DialogDescription>
            {amountLabel}：<span className="font-semibold text-foreground">{formatMoney(amount)}</span>
          </DialogDescription>
        </DialogHeader>

        {/* 步骤 1: 选择支付方式 */}
        {step === "method" && (
          <div className="grid grid-cols-3 gap-3 py-2">
            <button
              className="flex flex-col items-center gap-2 rounded-lg border-2 p-4 hover:border-primary hover:bg-accent transition-colors"
              onClick={() => handleSelectMethod("offline")}
            >
              <Smartphone className="h-8 w-8 text-blue-600" />
              <span className="text-sm font-medium">第三方</span>
              <span className="text-xs text-muted-foreground">银行/POS/监管平台</span>
            </button>

            <button
              className="flex flex-col items-center gap-2 rounded-lg border-2 p-4 hover:border-primary hover:bg-accent transition-colors"
              onClick={() => handleSelectMethod("wechat")}
            >
              <svg className="h-8 w-8" viewBox="0 0 24 24" fill="#07C160">
                <path d="M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05a6.297 6.297 0 0 1-.24-1.722c0-3.623 3.2-6.584 7.2-6.584.34 0 .67.03.998.06C16.558 4.46 12.962 2.188 8.691 2.188zm5.8 14.09c-.36 0-.711-.03-1.06-.06-2.32-.18-4.32-1.23-5.7-2.82a5.14 5.14 0 0 1-.33-.42c.55.07 1.1.12 1.67.12.43 0 .85-.03 1.27-.08 3.79-.45 6.67-3.19 7.27-6.7C20.97 7.82 24 10.73 24 14.22c0 1.94-1.03 3.69-2.64 4.87a.52.52 0 0 0-.19.58l.34 1.3c.01.06.04.12.04.19 0 .14-.11.26-.26.26a.28.28 0 0 1-.15-.05l-1.67-.98a.76.76 0 0 0-.63-.08c-.87.24-1.79.37-2.74.37z" />
              </svg>
              <span className="text-sm font-medium">微信支付</span>
              <span className="text-xs text-muted-foreground">扫码支付</span>
            </button>

            <button
              className="flex flex-col items-center gap-2 rounded-lg border-2 p-4 hover:border-primary hover:bg-accent transition-colors"
              onClick={() => handleSelectMethod("alipay")}
            >
              <svg className="h-8 w-8" viewBox="0 0 24 24" fill="#1677FF">
                <path d="M21.422 14.836c-1.676-.794-3.534-1.648-4.023-1.87a12.675 12.675 0 0 0 1.126-3.166h-3.3V8.4h3.9V7.5h-3.9V5.1h-1.5s-.007.55-.007.75c0 .2-.163.75-.163.75H10.95v.9h3.15v1.4h-2.55v.9h5.063a10.263 10.263 0 0 1-.695 2.015c-1.2-.395-2.478-.695-3.11-.695-2.265 0-3.413 1.333-3.413 2.665 0 1.695 1.703 2.835 4.125 2.835 1.636 0 3.136-.607 4.31-1.478.78.456 3.073 1.607 3.073 1.607l.519-1.815zM12.675 17.58c-1.785 0-2.625-.75-2.625-1.635 0-.885.75-1.665 1.995-1.665.94 0 2.04.285 3.285.855-.975.96-2.1 1.545-2.655 2.445z" />
              </svg>
              <span className="text-sm font-medium">支付宝</span>
              <span className="text-xs text-muted-foreground">扫码支付</span>
            </button>
          </div>
        )}

        {/* 步骤 2: 选择子渠道 */}
        {step === "subchannel" && (
          <div className="space-y-3 py-2">
            <RadioGroup
              value={subChannel || ""}
              onValueChange={(v) => handleSelectSubChannel(v as SubChannel)}
            >
              {SUB_CHANNELS.map((ch) => (
                <label
                  key={ch.value}
                  className="flex items-center gap-3 rounded-lg border p-3 cursor-pointer hover:bg-accent transition-colors"
                >
                  <RadioGroupItem value={ch.value} />
                  <ch.icon className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">{ch.label}</p>
                    <p className="text-xs text-muted-foreground">{ch.desc}</p>
                  </div>
                </label>
              ))}
            </RadioGroup>
            <Button variant="ghost" size="sm" onClick={() => setStep("method")}>
              ← 返回
            </Button>
          </div>
        )}

        {/* 步骤 3: 上传凭证 */}
        {step === "proof" && (
          <div className="space-y-4 py-2">
            {subChannel === "emergency_qr" && campusQrCodes.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">
                  校区应急码（展示给学生扫码）<span className="ml-1 text-xs text-muted-foreground font-normal">点击放大</span>
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {campusQrCodes.map((qr) => (
                    <div key={qr.id} className="rounded-lg border p-2 text-center">
                      <button
                        type="button"
                        onClick={() => setEnlargedQr({ url: qr.imageUrl, name: qr.name })}
                        className="block mx-auto rounded hover:ring-2 hover:ring-primary/50 transition focus:outline-none focus:ring-2 focus:ring-primary"
                        title="点击放大"
                      >
                        <img
                          src={qr.imageUrl}
                          alt={qr.name}
                          className="h-48 w-48 object-contain rounded"
                          style={{ imageRendering: "pixelated" }}
                        />
                      </button>
                      <p className="text-xs text-muted-foreground mt-1">{qr.name}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-sm font-medium">支付凭证（最多10张）</Label>
              <div className="grid grid-cols-5 gap-2">
                {proofImages.map((url, i) => (
                  <div key={i} className="relative group rounded-lg border overflow-hidden aspect-square">
                    <img src={url} alt={`凭证${i + 1}`} className="h-full w-full object-cover" />
                    <button
                      className="absolute top-0.5 right-0.5 bg-black/60 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={() => removeImage(i)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {proofImages.length < 10 && (
                  <button
                    className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed aspect-square hover:border-primary hover:bg-accent transition-colors"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                  >
                    {uploading ? (
                      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    ) : (
                      <>
                        <Upload className="h-5 w-5 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground mt-1">上传</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleFileSelect}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-sm">渠道流水号（选填）</Label>
              <Input
                placeholder="第三方平台的交易流水号"
                value={channelOrderNo}
                onChange={(e) => setChannelOrderNo(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-sm">备注（选填）</Label>
              <Textarea
                placeholder="补充说明..."
                value={proofRemark}
                onChange={(e) => setProofRemark(e.target.value)}
                rows={2}
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="ghost" size="sm" onClick={() => { setStep("subchannel"); setProofImages([]); }}>
                ← 返回
              </Button>
              <Button onClick={handleSubmitOffline} disabled={submitting || proofImages.length === 0}>
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                提交支付凭证
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* 微信/支付宝 二维码 */}
        {(step === "wechat_qr" || step === "alipay_qr") && (
          <div className="flex flex-col items-center gap-4 py-4">
            {qrLoading ? (
              <div className="flex flex-col items-center gap-3 py-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                <p className="text-sm text-muted-foreground">正在生成支付二维码...</p>
              </div>
            ) : qrCodeUrl ? (
              <>
                <div className="rounded-lg border p-4 bg-white">
                  <QRCodeSVG value={qrCodeUrl} size={200} />
                </div>
                <p className="text-sm text-muted-foreground">
                  {step === "wechat_qr" ? "请使用微信扫描二维码完成支付" : "请使用支付宝扫描二维码完成支付"}
                </p>
                <p className="text-lg font-semibold" style={{ color: step === "wechat_qr" ? "#07C160" : "#1677FF" }}>
                  {formatMoney(amount)}
                </p>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  等待支付结果...
                </div>
              </>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => { reset(); setStep("method"); }}>
              ← 返回选择支付方式
            </Button>
          </div>
        )}

        {/* 支付成功 */}
        {step === "pay_success" && (
          <div className="flex flex-col items-center gap-4 py-8">
            <CheckCircle2 className="h-16 w-16 text-green-500" />
            <p className="text-lg font-semibold">支付成功！</p>
            <p className="text-sm text-muted-foreground">
              {bizType === "deposit" ? "定金已到账，即将关闭..." : "课时已自动生成，即将关闭..."}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
    )}
    {/* 应急码放大查看 */}
    {enlargedQr && portalContainer && (
      <Dialog open={!!enlargedQr} onOpenChange={(o) => { if (!o) setEnlargedQr(null); }}>
        <DialogContent className="max-w-md" container={portalContainer}>
          <DialogHeader>
            <DialogTitle>{enlargedQr.name}</DialogTitle>
            <DialogDescription>展示给学生扫码支付</DialogDescription>
          </DialogHeader>
          <div className="flex justify-center py-2">
            <img
              src={enlargedQr.url}
              alt={enlargedQr.name}
              className="w-full max-w-[420px] h-auto object-contain rounded border"
              style={{ imageRendering: "pixelated" }}
            />
          </div>
        </DialogContent>
      </Dialog>
    )}
    </>
  );
}
