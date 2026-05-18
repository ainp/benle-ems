"use client";

import { useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import type { SubscribeCadence, SubscribeChannel, SubscribeMenuProps } from "./types";

const CADENCE: Array<{ value: SubscribeCadence; label: string }> = [
  { value: "daily", label: "每日" },
  { value: "weekly", label: "每周一" },
  { value: "monthly", label: "每月 1 日" },
];

export function SubscribeMenu({ currentSubscription, onSubmit, disabled }: SubscribeMenuProps) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(currentSubscription?.enabled ?? false);
  const [cadence, setCadence] = useState<SubscribeCadence>(currentSubscription?.cadence ?? "weekly");
  const [channels, setChannels] = useState<SubscribeChannel[]>(currentSubscription?.channels ?? ["wechat"]);
  const [submitting, setSubmitting] = useState(false);

  const toggleChannel = (ch: SubscribeChannel) => {
    setChannels((prev) => (prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch]));
  };

  const submit = async () => {
    setSubmitting(true);
    try {
      await onSubmit({ cadence, channels, enabled });
      setOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const Icon = enabled ? Bell : BellOff;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Icon className="mr-1 size-4" />
          {enabled ? "已订阅" : "订阅"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" align="end">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <Label className="text-sm">推送开关</Label>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className={enabled ? "" : "opacity-50 pointer-events-none"}>
            <Label className="text-sm">推送频率</Label>
            <RadioGroup value={cadence} onValueChange={(v) => setCadence(v as SubscribeCadence)} className="mt-2">
              {CADENCE.map((c) => (
                <div key={c.value} className="flex items-center gap-2">
                  <RadioGroupItem value={c.value} id={`cad-${c.value}`} />
                  <Label htmlFor={`cad-${c.value}`} className="font-normal text-sm">{c.label}</Label>
                </div>
              ))}
            </RadioGroup>
          </div>
          <div className={enabled ? "" : "opacity-50 pointer-events-none"}>
            <Label className="text-sm">推送渠道</Label>
            <div className="mt-2 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="ch-wechat" checked={channels.includes("wechat")} onCheckedChange={() => toggleChannel("wechat")} />
                <Label htmlFor="ch-wechat" className="font-normal text-sm">微信模板消息</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox id="ch-email" checked={channels.includes("email")} onCheckedChange={() => toggleChannel("email")} />
                <Label htmlFor="ch-email" className="font-normal text-sm">邮件</Label>
              </div>
            </div>
          </div>
          <Button size="sm" className="w-full" onClick={submit} disabled={submitting}>
            {submitting ? "保存中..." : "保存"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
