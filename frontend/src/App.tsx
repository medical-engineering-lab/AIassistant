import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import MainLayout from './layout/MainLayout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Courses from './pages/Courses'
import AIGenerate from './pages/AIGenerate'
import QuestionBank from './pages/QuestionBank'
import ImportPage from './pages/ImportPage'
import Schedule from './pages/Schedule'
import SmartExam from './pages/SmartExam'
import Statistics from './pages/Statistics'
import ExportCenter from './pages/ExportCenter'
import UserAdmin from './pages/UserAdmin'
import AISettings from './pages/AISettings'
import Profile from './pages/Profile'
import { getToken } from './lib/auth'

function Protected({ children }: { children: React.ReactNode }) {
  const location = useLocation()
  if (!getToken()) return <Navigate to="/login" state={{ from: location }} replace />
  return <>{children}</>
}

/** 仅管理员可见的路由，普通用户访问时回到首页 */
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { isAdmin } = useAuth()
  if (!isAdmin) return <Navigate to="/" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/"
          element={
            <Protected>
              <MainLayout />
            </Protected>
          }
        >
          <Route index element={<Dashboard />} />
          <Route path="courses" element={<Courses />} />
          <Route path="questions" element={<QuestionBank />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="schedule" element={<Schedule />} />
          <Route path="generate" element={<AIGenerate />} />
          <Route path="exam" element={<SmartExam />} />
          <Route path="stats" element={<Statistics />} />
          <Route path="export" element={<ExportCenter />} />
          <Route path="ai-settings" element={<AISettings />} />
          <Route path="profile" element={<Profile />} />
          <Route
            path="users"
            element={
              <AdminOnly>
                <UserAdmin />
              </AdminOnly>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
