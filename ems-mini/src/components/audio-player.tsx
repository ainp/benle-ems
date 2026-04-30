/**
 * 内联音频播放器 — 替代 InnerAudioContext 后台静默播放
 * 功能：播放/暂停、进度条、当前时间/总时长
 * 全局同一时刻只播放一个音频
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { View, Text, Slider } from "@tarojs/components";
import Taro from "@tarojs/taro";
import "./audio-player.scss";

/** 全局当前播放实例（同时只播一个） */
let globalPlaying: { stop: () => void } | null = null;

interface AudioPlayerProps {
  src: string;
  title?: string;
}

function formatTime(sec: number): string {
  if (!sec || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export default function AudioPlayer({ src, title }: AudioPlayerProps) {
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seeking, setSeeking] = useState(false);
  const audioRef = useRef<Taro.InnerAudioContext | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 初始化音频上下文
  useEffect(() => {
    const ctx = Taro.createInnerAudioContext();
    ctx.src = src;
    ctx.obeyMuteSwitch = false;

    ctx.onCanplay(() => {
      if (ctx.duration > 0) setDuration(ctx.duration);
    });

    ctx.onPlay(() => setPlaying(true));
    ctx.onPause(() => setPlaying(false));
    ctx.onStop(() => {
      setPlaying(false);
      setCurrentTime(0);
    });
    ctx.onEnded(() => {
      setPlaying(false);
      setCurrentTime(0);
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    });
    ctx.onError(() => {
      setPlaying(false);
      Taro.showToast({ title: "音频播放失败", icon: "none" });
    });

    // 部分机型 onCanplay 拿不到 duration，延迟重试
    ctx.onTimeUpdate(() => {
      if (ctx.duration > 0 && duration === 0) {
        setDuration(ctx.duration);
      }
    });

    audioRef.current = ctx;

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      ctx.stop();
      ctx.destroy();
      if (globalPlaying?.stop === stopPlayback) {
        globalPlaying = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  // 轮询更新当前时间
  useEffect(() => {
    if (playing) {
      timerRef.current = setInterval(() => {
        const ctx = audioRef.current;
        if (ctx && !seeking) {
          setCurrentTime(ctx.currentTime || 0);
          if (ctx.duration > 0) setDuration(ctx.duration);
        }
      }, 300);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [playing, seeking]);

  const stopPlayback = useCallback(() => {
    audioRef.current?.pause();
    setPlaying(false);
  }, []);

  function handleToggle() {
    const ctx = audioRef.current;
    if (!ctx) return;

    if (playing) {
      ctx.pause();
    } else {
      // 停止其他播放中的音频
      if (globalPlaying && globalPlaying.stop !== stopPlayback) {
        globalPlaying.stop();
      }
      globalPlaying = { stop: stopPlayback };
      ctx.play();
    }
  }

  function handleSeekChange(val: number) {
    setSeeking(false);
    const ctx = audioRef.current;
    if (ctx && duration > 0) {
      const t = (val / 100) * duration;
      ctx.seek(t);
      setCurrentTime(t);
    }
  }

  function handleSeeking() {
    setSeeking(true);
  }

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <View className="audio-player">
      {/* 播放/暂停按钮 */}
      <View className="ap-play-btn" onClick={handleToggle}>
        <Text className="ap-play-icon">{playing ? "⏸" : "▶"}</Text>
      </View>

      {/* 信息+进度 */}
      <View className="ap-content">
        {title && (
          <Text className="ap-title">{title}</Text>
        )}
        <View className="ap-progress-row">
          <Text className="ap-time">{formatTime(currentTime)}</Text>
          <Slider
            className="ap-slider"
            min={0}
            max={100}
            step={1}
            value={Math.round(progress)}
            activeColor="#1890ff"
            backgroundColor="#e8e8e8"
            blockSize={12}
            onChange={(e) => handleSeekChange(e.detail.value)}
            onChanging={handleSeeking}
          />
          <Text className="ap-time">{formatTime(duration)}</Text>
        </View>
      </View>
    </View>
  );
}
