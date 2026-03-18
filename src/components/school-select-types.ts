// 学校选择器相关的共享类型定义

export interface CampusSchoolOption {
  id: string;
  name: string;
  level: string;
  district: string;
}

export interface SchoolDictOption {
  id: string;
  name: string;
  level: string;
  district: string;
  address: string | null;
}
