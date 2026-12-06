import { AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

export function PageError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="px-4 lg:px-6"><Alert variant="destructive"><AlertCircle /><AlertTitle>{message}</AlertTitle>
    <AlertDescription><Button variant="outline" size="sm" onClick={retry}>다시 시도</Button></AlertDescription></Alert></div>
}
