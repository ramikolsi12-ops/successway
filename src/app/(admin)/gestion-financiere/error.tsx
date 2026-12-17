"use client";
import { Button, Result } from "antd";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <Result status="error" title="Les données n’ont pas pu être chargées" subTitle="Réessayez après avoir vérifié la connexion au service." extra={<Button type="primary" onClick={reset}>Réessayer</Button>} />;
}
