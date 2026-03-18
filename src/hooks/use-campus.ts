"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

interface CampusItem {
  id: string;
  name: string;
}

interface CampusStore {
  campusId: string | null;
  campusName: string | null;
  campusList: CampusItem[];
  setCampus: (id: string, name: string) => void;
  setCampusList: (list: CampusItem[]) => void;
}

export const useCampusStore = create<CampusStore>()(
  persist(
    (set) => ({
      campusId: null,
      campusName: null,
      campusList: [],
      setCampus: (id, name) => set({ campusId: id, campusName: name }),
      setCampusList: (list) => set({ campusList: list }),
    }),
    {
      name: "ems-campus",
    }
  )
);
