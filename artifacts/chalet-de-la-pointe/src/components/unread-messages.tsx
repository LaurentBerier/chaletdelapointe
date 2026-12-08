import { useQuery } from "@tanstack/react-query";
import { ownerRequest, useAuth } from "@/context/AuthContext";
import { managesStays } from "../../../../lib/shared/reservation-roles";

export function useUnreadMessages() {
  const { user } = useAuth();
  const enabled = user?.accountStatus === "approved" && managesStays(user);
  const query = useQuery({
    queryKey: ["unread-messages", user?.id],
    enabled,
    queryFn: () => ownerRequest<{ total: number }>("/admin/messages/unread"),
    refetchInterval: 15000,
    staleTime: 10000,
  });
  return enabled ? query.data?.total || 0 : 0;
}

export function UnreadBadge({ count }: { count: number }) {
  if (!count) return null;
  const label = `${count} message${count > 1 ? "s" : ""} non lu${count > 1 ? "s" : ""}`;
  return (
    <span className="mail-unread-badge" title={label} aria-label={label}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
