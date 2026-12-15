import { Sidebar } from '@/components/nav';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="shell">
            <Sidebar />
            <main className="shell-main">
                {children}
            </main>
        </div>
    );
}
