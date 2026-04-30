"use client";

interface MediaPlayerProps {
  url: string;
  type: "audio" | "video";
  fileName?: string;
  className?: string;
}

/** 音视频播放器 */
export function MediaPlayer({ url, type, fileName, className }: MediaPlayerProps) {
  if (type === "audio") {
    return (
      <div className={className}>
        {fileName && <p className="text-xs text-muted-foreground mb-1">🎵 {fileName}</p>}
        <audio controls preload="metadata" className="w-full max-w-md">
          <source src={url} />
          浏览器不支持音频播放
        </audio>
      </div>
    );
  }

  return (
    <div className={className}>
      {fileName && <p className="text-xs text-muted-foreground mb-1">🎬 {fileName}</p>}
      <video controls preload="metadata" className="w-full max-w-lg rounded">
        <source src={url} />
        浏览器不支持视频播放
      </video>
    </div>
  );
}
