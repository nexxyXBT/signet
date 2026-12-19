import { useState } from 'react';
import { Toaster, toast } from 'sonner';
import { LandingGate } from './components/LandingGate';
import { Shell, type NavTab } from './components/Shell';
import { TreasuryView } from './components/TreasuryView';
import { StreamsView } from './components/StreamsView';
import { MyPayView } from './components/MyPayView';
import { SolvencyView } from './components/SolvencyView';
import { connectSignet, type SignetSession } from './lib/signetClient';

export default function App() {
  const [enteredApp, setEnteredApp] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('treasury');
  const [session, setSession] = useState<SignetSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [sealedAll, setSealedAll] = useState(true);

  async function handleConnect() {
    setConnecting(true);
    try {
      const next = await connectSignet();
      setSession(next);
      setEnteredApp(true);
      toast.success('Enclave session active');
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Wallet connection failed');
    } finally {
      setConnecting(false);
    }
  }

  function handleDisconnect() {
    setSession(null);
    setSealedAll(true);
    setEnteredApp(false);
    toast('Session sealed and disconnected');
  }

  return (
    <>
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#0E1522',
            border: '1px solid #223049',
            color: '#EDF2F7',
          },
        }}
      />

      {!enteredApp ? (
        <LandingGate
          connecting={connecting}
          onConnect={handleConnect}
          onEnterReadOnly={() => setEnteredApp(true)}
        />
      ) : (
        <Shell
          activeTab={activeTab}
          onTabChange={setActiveTab}
          session={session}
          connecting={connecting}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          sealedAll={sealedAll}
          onToggleSealAll={() => setSealedAll((s) => !s)}
        >
          {activeTab === 'treasury' && (
            <TreasuryView
              session={session}
              sealedAll={sealedAll}
              onRevealAll={() => setSealedAll(false)}
            />
          )}
          {activeTab === 'streams' && (
            <StreamsView session={session} sealedAll={sealedAll} />
          )}
          {activeTab === 'mypay' && (
            <MyPayView
              session={session}
              sealedAll={sealedAll}
              onRevealAll={() => setSealedAll(false)}
            />
          )}
          {activeTab === 'solvency' && <SolvencyView session={session} />}
        </Shell>
      )}
    </>
  );
}
