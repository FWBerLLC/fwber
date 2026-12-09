import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth-context';
import { getGifts, sendGift, getReceivedGifts, Gift } from '@/lib/api/gifts';

export function useGifts() {
  return useQuery({
    queryKey: ['gifts'],
    queryFn: getGifts,
    staleTime: 1000 * 60 * 60, // 1 hour
  });
}

export function useReceivedGifts() {
  // account-scoped data — no fetch for anonymous visitors (401-avoidance, 2026-12-09)
  const { token } = useAuth();
  return useQuery({
    queryKey: ['received-gifts'],
    queryFn: getReceivedGifts,
    enabled: !!token,
  });
}

export function useSendGift() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ receiverId, giftId, message }: { receiverId: number; giftId: number; message?: string }) =>
      sendGift(receiverId, giftId, message),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['wallet'] }); // Update balance
      queryClient.invalidateQueries({ queryKey: ['received-gifts'] });
    },
  });
}
