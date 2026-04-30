"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { HolidaysDataTab } from "./holidays-data-tab";
import { HolidayPresetSourcesTab } from "./holiday-preset-sources-tab";
import { HolidayConflictsTab } from "./holiday-conflicts-tab";

export function HolidaysTab() {
  const { isSuperAdmin } = useAuth();

  return (
    <div className="h-full flex flex-col">
      <Tabs defaultValue="data" className="flex-1 min-h-0 flex flex-col">
        <TabsList className="shrink-0 mb-3">
          <TabsTrigger value="data">假期数据</TabsTrigger>
          <TabsTrigger value="conflicts">假期冲突</TabsTrigger>
          {isSuperAdmin && <TabsTrigger value="sources">预设数据源</TabsTrigger>}
        </TabsList>
        <TabsContent value="data" className="flex-1 min-h-0 overflow-y-auto">
          <HolidaysDataTab />
        </TabsContent>
        <TabsContent value="conflicts" className="flex-1 min-h-0 overflow-y-auto">
          <HolidayConflictsTab />
        </TabsContent>
        {isSuperAdmin && (
          <TabsContent value="sources" className="flex-1 min-h-0 overflow-y-auto">
            <HolidayPresetSourcesTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
