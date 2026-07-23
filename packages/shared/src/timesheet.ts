export interface Project {
  id: number;
  code: string;
  name: string;
  description?: string | null;
  is_active: boolean;
}

export interface TimesheetEntry {
  id: number;
  user_id: number;
  date: string;
  project_id: number;
  project_name: string;
  hours: number;
  notes: string;
}

export interface CreateTimesheetRequest {
  project_id: number;
  date: string;
  hours: number;
  notes?: string;
}
