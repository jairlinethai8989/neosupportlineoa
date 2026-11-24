import { HospitalPortalClient } from '@/components/hospital/HospitalPortalClient';

export const metadata = {
  title: 'Hospital Command Portal | Neo Support',
  description: 'Shared hospital ticket tracking dashboard powered by Neo Support',
  robots: {
    index: false,
    follow: false,
  },
};

export default function HospitalPortalPage() {
  return <HospitalPortalClient />;
}
