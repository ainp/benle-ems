"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { toast } from "sonner";

const FETCH_TIMEOUT = 15_000; // 15 秒超时

interface FetchState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  meta?: { page: number; pageSize: number; total: number };
  error?: { code: string; message: string };
}

/** 通用分页数据请求 Hook */
export function usePaginatedFetch<T>() {
  const [state, setState] = useState<{
    data: T[];
    total: number;
    loading: boolean;
    error: string | null;
  }>({
    data: [],
    total: 0,
    loading: false,
    error: null,
  });

  const abortRef = useRef<AbortController | null>(null);
  // 请求计数器：区分"被新请求替代的 abort"和"被 cleanup/freeze 触发的 abort"
  const requestIdRef = useRef(0);

  // 组件卸载 / Suspense freeze 时取消请求
  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  const fetchData = useCallback(async (url: string) => {
    // 取消上一次未完成的请求
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const thisRequestId = ++requestIdRef.current;
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      const json: PaginatedResponse<T> = await res.json();
      if (json.success) {
        setState({
          data: json.data,
          total: json.meta?.total ?? 0,
          loading: false,
          error: null,
        });
      } else {
        setState((prev) => ({
          ...prev,
          loading: false,
          error: json.error?.message ?? "请求失败",
        }));
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (err instanceof DOMException && err.name === "AbortError") {
        // 被新请求替代时不更新状态；被 cleanup/freeze 取消时重置 loading
        if (requestIdRef.current === thisRequestId) {
          setState((prev) => ({ ...prev, loading: false }));
        }
        return;
      }
      setState((prev) => ({
        ...prev,
        loading: false,
        error: "网络请求失败",
      }));
    }
  }, []);

  return { ...state, fetchData };
}

/** 通用 mutation Hook（POST/PUT/DELETE） */
export function useMutation<TInput, TOutput = unknown>() {
  const [state, setState] = useState<FetchState<TOutput>>({
    data: null,
    loading: false,
    error: null,
  });

  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  // 同步 ref 暴露最近一次的错误信息：setState 是异步的，调用方在 await mutate() 之后立即读 state.error 拿不到实时值
  const lastErrorRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const mutate = useCallback(
    async (url: string, method: string, body?: TInput): Promise<TOutput | null> => {
      // 防止重复提交
      if (loadingRef.current) return null;
      loadingRef.current = true;
      lastErrorRef.current = null;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

      setState({ data: null, loading: true, error: null });
      try {
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const json = await res.json();
        loadingRef.current = false;
        if (!mountedRef.current) return null;
        if (json.success) {
          setState({ data: json.data, loading: false, error: null });
          return json.data;
        } else {
          // 后端明确返回了 error.message：直接展示具体原因（如同名校验、权限不足等业务错误），
          // 让调用方原有的通用 fallback toast 不再显示重复信息。
          const backendMsg = json.error?.message;
          if (backendMsg) {
            toast.error(backendMsg);
          }
          const msg = backendMsg ?? "操作失败";
          lastErrorRef.current = msg;
          setState({ data: null, loading: false, error: msg });
          return null;
        }
      } catch (err) {
        clearTimeout(timeoutId);
        loadingRef.current = false;
        if (!mountedRef.current) return null;
        const message = err instanceof DOMException && err.name === "AbortError"
          ? "请求超时，请重试"
          : "网络请求失败，请检查网络后重试";
        toast.error(message);
        lastErrorRef.current = message;
        setState({ data: null, loading: false, error: message });
        return null;
      }
    },
    []
  );

  return { ...state, mutate, lastErrorRef };
}
