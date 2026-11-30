/*
=========================================================
dashboardService.js

תיאור הקובץ:
מרכז את בקשות ה-API הקשורות לדשבורדים
של המשתמש ושל הספרן.
=========================================================
*/

import axios from "axios";

import { buildApiUrl } from "../config/api";

/*
---------------------------------------------------------
getUserDashboardStats

תפקיד:
טוענת את נתוני הדשבורד של המשתמש המחובר,
כולל סטטיסטיקות והזמנות עתידיות.
---------------------------------------------------------
*/
export function getUserDashboardStats() {
  return axios.get(buildApiUrl("/user/dashboard-stats"), {
    withCredentials: true,
  });
}

let dashboardRequest = null;

// משתפת בקשה פעילה בין רכיבי הדשבורד.
export function getLibrarianDashboardStats() {
  if (!dashboardRequest) {
    dashboardRequest = axios
      .get(buildApiUrl("/api/librarian/dashboard-stats"), {
        withCredentials: true,
        timeout: 10000,
      })
      .finally(() => {
        dashboardRequest = null;
      });
  }
  return dashboardRequest;
}
