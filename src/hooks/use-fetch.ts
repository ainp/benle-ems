"use client";

import { useState, useCallback, useRef, useEffect } from "react";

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

  // 组件卸载时取消请求
  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  const fetchData = useCallback(async (url: string) => {
    // 取消上一次未完成的请求
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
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
        // 被取消的请求不更新状态（可能是新请求替代了旧请求）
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

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const mutate = useCallback(
    async (url: string, method: string, body?: TInput): Promise<TOutput | null> => {
      // 防止重复提交
      if (loadingRef.current) return null;
      loadingRef.current = true;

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
          setState({
            data: null,
            loading: false,
            error: json.error?.message ?? "操作失败",
          });
          return null;
        }
      } catch (err) {
        clearTimeout(timeoutId);
        loadingRef.current = false;
        if (!mountedRef.current) return null;
        const message = err instanceof DOMException && err.name === "AbortError"
          ? "请求超时，请重试"
          : "网络请求失败";
        setState({ data: null, loading: false, error: message });
        return null;
      }
    },
    []
  );

  return { ...state, mutate };
}
