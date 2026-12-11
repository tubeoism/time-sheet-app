import Layout from '../components/Layout';
import AttendanceCard from '../components/AttendanceCard';
import TimesheetWidget from '../components/TimesheetWidget';
import RequestsWidget from '../components/RequestsWidget';

export default function Dashboard() {
  return (
    <Layout>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <AttendanceCard />
        <TimesheetWidget />
        <RequestsWidget />
      </div>
    </Layout>
  );
}
