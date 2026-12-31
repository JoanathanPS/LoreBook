"use client";

import { useState, useTransition } from "react";
import { Laptop, MonitorSmartphone, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/actions/auth";
import { endDevice, endOtherDevices } from "@/lib/actions/devices";
import styles from "./Devices.module.css";

export interface DeviceRow {
  id: string;
  name: string;
  phone: boolean;
  seen: string;
  current: boolean;
}

export function DevicesCard({
  devices,
  cardClass,
  titleClass,
}: {
  devices: DeviceRow[] | null;
  cardClass: string;
  titleClass: string;
}) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run(id: string, action: () => Promise<{ error?: string }>) {
    setBusy(id);
    setError(null);
    start(async () => {
      const res = await action();
      if (res.error) setError(res.error);
      setBusy(null);
    });
  }

  const others = devices?.filter((d) => !d.current).length ?? 0;

  return (
    <div className={cardClass} id="devices">
      <div className={titleClass}>
        <MonitorSmartphone size={18} className="text-primary" />
        <span>Devices</span>
      </div>
      {!devices ? (
        <p className={styles.note}>Couldn&rsquo;t load your devices. Refresh the page to try again.</p>
      ) : (
        <>
          <ul className={styles.list}>
            {devices.map((d) => (
              <li key={d.id} className={styles.device}>
                {d.phone ? <Smartphone size={18} aria-hidden /> : <Laptop size={18} aria-hidden />}
                <div className={styles.about}>
                  <p className={styles.name}>{d.name}</p>
                  <p className={styles.note}>{d.current ? "This device" : d.seen}</p>
                </div>
                {d.current ? (
                  <form action={signOut}>
                    <Button type="submit" variant="outline" size="sm">
                      Sign out
                    </Button>
                  </form>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    aria-label={`Sign out ${d.name}`}
                    onClick={() => run(d.id, () => endDevice(d.id))}
                  >
                    {busy === d.id ? "Signing out" : "Sign out"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {others > 0 && (
            <div className={styles.foot}>
              <p className={styles.note}>A signed-out device is sent to the login page the next time it opens LoreBook.</p>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run("others", endOtherDevices)}>
                {busy === "others" ? "Signing out" : "Sign out all other devices"}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
