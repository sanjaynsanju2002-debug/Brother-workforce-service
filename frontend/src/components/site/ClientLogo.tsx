import { useState } from "react";
import { Building2 } from "lucide-react";
import type { Client } from "@/types";

const CLIENT_LOGO_FALLBACKS: Record<string, string> = { "SSB Technologies": "/client-logos/ssbt.png", "Dhatu Organics & Naturals": "/client-logos/dhatu.jpg" };

type Props = {
  client: Pick<Client, "id" | "name" | "logo_filename">;
  admin?: boolean;
  revision?: number;
};

export default function ClientLogo(props: Props) {
  const { client, revision } = props;
  return <LogoImage key={JSON.stringify([client.id, client.logo_filename, client.name, revision])} {...props} />;
}

function LogoImage({ client, admin, revision }: Props) {
  const [uploadFailed, setUploadFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const uploaded = Boolean(client.logo_filename) && !uploadFailed;
  const fallback = Object.hasOwn(CLIENT_LOGO_FALLBACKS, client.name) && !fallbackFailed
    ? CLIENT_LOGO_FALLBACKS[client.name] : undefined;
  const source = uploaded
    ? `/api/clients/${client.id}/logo${revision ? "?v=" + revision : ""}`
    : fallback;

  return <>
    {source ? <img src={source} alt={client.name}
      className={admin ? "h-9 w-9 rounded object-contain" : "h-20 w-full max-w-[180px] object-contain"}
      onError={() => uploaded ? setUploadFailed(true) : setFallbackFailed(true)} />
      : <Building2 className={admin ? "h-6 w-6 text-slate-300" : "h-7 w-7 text-slate-400"} aria-hidden="true" />}
    {admin && uploadFailed && <span className="block text-xs text-amber-800">
      {fallback ? "Showing fallback. Check uploaded logo." : "Uploaded logo unavailable."}
    </span>}
  </>;
}
