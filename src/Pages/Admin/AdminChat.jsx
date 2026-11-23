import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Modal, message, Form, Select, InputNumber } from 'antd';
import io from 'socket.io-client';
import axiosInstance, { api } from '../../API/api';
import { useNavigate, useLocation } from 'react-router-dom';
import { jwtDecode } from 'jwt-decode';
import EmojiPicker from 'emoji-picker-react';
import useChatSounds from '../../Utils/useChatSounds';
import SEOHead from '../../Component/SEO/SEOHead';
import ServiceChatCard from '../../Component/Chat/ServiceChatCard';
import formatINR from '../../Utils/formatINR';

const SOCKET_URL = process.env.REACT_APP_API_URL || process.env.REACT_APP_BACKEND || 'http://localhost:8090';

const AdminChat = ({ isEmbedded = false, prefillUserId = null }) => {
  const [threads, setThreads] = useState([]);
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [deals, setDeals] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [searchChat, setSearchChat] = useState('');
  const [searchDeal, setSearchDeal] = useState('');
  const [channels, setChannels] = useState([]);
  const [selectedDeal, setSelectedDeal] = useState(null);
  const [isDealModalVisible, setIsDealModalVisible] = useState(false);

  const [users, setUsers] = useState([]);
  
  const [socket, setSocket] = useState(null);
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [form] = Form.useForm();
  const selectedSellerId = Form.useWatch('sellerId', form);
  const [activeMenuId, setActiveMenuId] = useState(null);
  const [activeEmojiId, setActiveEmojiId] = useState(null);
  const [showFullPickerId, setShowFullPickerId] = useState(null);
  const [mobileTab, setMobileTab] = useState('chat');
  // In-app live notification toasts (shown even when no thread is open)
  const [liveToasts, setLiveToasts] = useState([]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (!e.target.closest('.msg-action-btn') && !e.target.closest('.msg-popup')) {
        setActiveMenuId(null);
        setActiveEmojiId(null);
        setShowFullPickerId(null);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);
  
  useEffect(() => {
    const fetchSellerChannels = async () => {
      if (!selectedSellerId) {
        setChannels([]);
        return;
      }
      try {
        const response = await axiosInstance.get(`${api}/admin/users/${selectedSellerId}/channels`);
        if (response.data?.success) {
          // Filter out channels that are already sold
          const activeChannels = (response.data.channels || []).filter(c => 
            !c.sold && (!c.status || c.status.toLowerCase() !== 'sold')
          );
          setChannels(activeChannels);
        }
      } catch (error) {
        console.error('Error fetching seller channels:', error);
      }
    };
    fetchSellerChannels();
  }, [selectedSellerId]);
  
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const chatContainerRef = useRef(null);
  // Keep a ref to activeThread so the socket handler (closed over on mount) can
  // always read the LATEST value without needing to re-register.
  const activeThreadRef = useRef(null);
  const { playIncomingSound, playNotificationSound } = useChatSounds();
  
  const token = localStorage.getItem('token');
  let currentUserId = null;
  if (token) {
    try {
      const decoded = jwtDecode(token);
      currentUserId = decoded.userId || decoded._id || decoded.id;
    } catch (e) {}
  }
  const navigate = useNavigate();
  const location = useLocation();

  const fetchThreads = useCallback(async () => {
    try {
      const res = await axiosInstance.get(`${api}/admin/chats`);
      if (res.data.success) setThreads(res.data.threads);
    } catch (err) {
      console.error(err);
    }
  }, []);

  // Several messages in a burst cause one list reload, not one each
  const threadsRefreshTimerRef = useRef(null);
  const scheduleThreadsRefresh = useCallback(() => {
    clearTimeout(threadsRefreshTimerRef.current);
    threadsRefreshTimerRef.current = setTimeout(fetchThreads, 2000);
  }, [fetchThreads]);

  useEffect(() => () => clearTimeout(threadsRefreshTimerRef.current), []);

  // Moves the thread to the top with its new last message straight away
  const applyMessageToThreads = useCallback((msg) => {
    const threadId = msg?.conversationId?._id || msg?.conversationId;
    if (!threadId) return;
    setThreads((prev) => {
      const index = prev.findIndex((t) => t._id === threadId);
      if (index === -1) return prev;
      const isViewing = activeThreadRef.current?._id === threadId;
      const updated = {
        ...prev[index],
        lastMessage: { ...msg, read: isViewing || msg.read },
        updatedAt: msg.createdAt || new Date().toISOString(),
      };
      return [updated, ...prev.filter((_, i) => i !== index)];
    });
  }, []);

  const fetchDeals = async () => {
    try {
      const res = await axiosInstance.get(`${api}/admin/deals`);
      if (res.data.success) setDeals(res.data.deals);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchAvailableChannels = async () => {
    // Only fetch globally if needed elsewhere, but we fetch by seller now
  };

  const fetchUsers = async () => {
    try {
      const res = await axiosInstance.get(`${api}/users`);
      if (res.data) setUsers(res.data);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (location.state?.prefillDeal) {
      setCreateModalVisible(true);
      const ch = location.state.prefillDeal;
      form.setFieldsValue({
        sellerId: ch.seller?._id || ch.seller,
        channelId: ch._id,
        dealPrice: ch.price
      });
      window.history.replaceState({}, document.title);
    }
  }, [location.state, form]);

  useEffect(() => {
    fetchThreads();
    fetchDeals();
    fetchAvailableChannels();
    fetchUsers();
    const newSocket = io(SOCKET_URL);
    setSocket(newSocket);

    // ── CRITICAL FIX: join the 'admins' room so backend push/socket
    // notifications reach this admin via io.to('admins').emit(...)
    newSocket.on('connect', () => {
      newSocket.emit('global_connect', { userId: currentUserId, role: 'admin' });
    });
    // Also emit immediately if already connected (reconnect scenario)
    if (newSocket.connected) {
      newSocket.emit('global_connect', { userId: currentUserId, role: 'admin' });
    }

    newSocket.on('receive_message', (msg) => {
      // The socket stays in every thread opened before, so only show messages for the open one
      const openThreadId = activeThreadRef.current?._id;
      const incomingThreadId = msg.conversationId?._id || msg.conversationId;
      if (openThreadId && incomingThreadId === openThreadId) {
        setMessages((prev) => (prev.some((m) => m._id === msg._id) ? prev : [...prev, msg]));
      }
      applyMessageToThreads(msg);
      scheduleThreadsRefresh();

      // Play correct sound based on whether admin is viewing the thread that got the message
      const msgThreadId = msg.conversationId || msg.threadId;
      const senderId    = msg.sender?._id || msg.sender;
      const isFromOther = senderId && senderId !== currentUserId;

      if (isFromOther) {
        const currentThread = activeThreadRef.current;
        const isActiveThread = currentThread && (
          currentThread._id === msgThreadId ||
          currentThread._id === msg.conversationId
        );

        if (isActiveThread) {
          // Admin is already looking at this chat → soft incoming ping
          playIncomingSound();
          newSocket.emit('mark_read', { threadId: msgThreadId, userId: currentUserId });
        } else {
          // Message is for a different (or no) thread → alert notification
          playNotificationSound();
        }
      }
    });

    // ─── global_notification: fires for ALL messages sent to any thread
    // even when the admin has not opened that thread yet.
    // This is the primary real-time alert path.
    newSocket.on('global_notification', ({ threadId, message: msg }) => {
      // 1. Update the thread list now, and confirm with the server shortly after
      applyMessageToThreads(msg);
      scheduleThreadsRefresh();

      const senderId = msg.sender?._id || msg.sender;
      const isFromOther = senderId && senderId !== currentUserId;
      if (!isFromOther) return;

      const currentThread = activeThreadRef.current;
      const isViewingThatThread = currentThread && currentThread._id === threadId;

      if (isViewingThatThread) {
        // Admin is already reading this exact conversation
        playIncomingSound();
      } else {
        // Admin is NOT looking at this chat — play strong alert + show toast
        playNotificationSound();

        const senderName = msg.sender?.name || 'A user';
        const preview    = msg.text
          ? msg.text.slice(0, 60) + (msg.text.length > 60 ? '…' : '')
          : msg.mediaUrl ? '📷 Image'
          : '📋 Update';

        const toastId = Date.now();
        setLiveToasts(prev => [
          ...prev,
          { id: toastId, senderName, preview, threadId }
        ]);
        // Auto-dismiss after 6 seconds
        setTimeout(() => {
          setLiveToasts(prev => prev.filter(t => t.id !== toastId));
        }, 6000);
      }
    });

    newSocket.on('message_updated', (updatedMsg) => {
      setMessages((prev) => prev.map(m => m._id === updatedMsg._id ? updatedMsg : m));
    });

    return () => {
      newSocket.off('receive_message');
      newSocket.off('global_notification');
      newSocket.off('message_updated');
      newSocket.close();
    };
  }, [currentUserId, playIncomingSound, playNotificationSound, fetchThreads, applyMessageToThreads, scheduleThreadsRefresh]);

  // Keep activeThreadRef in sync so the socket closure can read the latest value
  useEffect(() => {
    activeThreadRef.current = activeThread;
  }, [activeThread]);

  useEffect(() => {
    if (activeThread && socket) {
      socket.emit('join_thread', activeThread._id);
      socket.emit('mark_read', { threadId: activeThread._id, userId: currentUserId });
    }
  }, [activeThread, socket, currentUserId]);


  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const lastMessageIdRef = useRef(null);
  const prependAnchorRef = useRef(null);

  // Keeps the view on the newest message, and holds position when older ones are added on top
  useLayoutEffect(() => {
    const container = chatContainerRef.current;
    if (!container) return;

    if (prependAnchorRef.current) {
      const { height, top } = prependAnchorRef.current;
      container.scrollTop = container.scrollHeight - height + top;
      prependAnchorRef.current = null;
      return;
    }

    const lastId = messages[messages.length - 1]?._id || null;
    if (lastId !== lastMessageIdRef.current) {
      const isFirstLoad = lastMessageIdRef.current === null;
      lastMessageIdRef.current = lastId;
      container.scrollTo({ top: container.scrollHeight, behavior: isFirstLoad ? 'auto' : 'smooth' });
    }
  }, [messages]);

  const loadOlderMessages = useCallback(async () => {
    if (!activeThread || !hasMoreMessages || loadingOlder || !messages.length) return;
    const container = chatContainerRef.current;
    const threadId = activeThread._id;
    setLoadingOlder(true);
    try {
      const res = await axiosInstance.get(`${api}/admin/chats/${threadId}?before=${messages[0]._id}`);
      // Ignore the result if the admin has switched chats meanwhile
      if (res.data.success && activeThreadRef.current?._id === threadId) {
        if (container) prependAnchorRef.current = { height: container.scrollHeight, top: container.scrollTop };
        setMessages((prev) => [...res.data.messages, ...prev]);
        setHasMoreMessages(Boolean(res.data.hasMore));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingOlder(false);
    }
  }, [activeThread, hasMoreMessages, loadingOlder, messages]);



  const loadThread = async (thread) => {
    try {
      const res = await axiosInstance.get(`${api}/admin/chats/${thread._id}`);
      if (res.data.success) {
        lastMessageIdRef.current = null;
        setActiveThread(res.data.thread);
        setMessages(res.data.messages);
        setHasMoreMessages(Boolean(res.data.hasMore));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const loadThreadByUserId = useCallback(async (userId) => {
    try {
      const res = await axiosInstance.get(`${api}/admin/chats/user/${userId}`);
      if (res.data.success) {
        lastMessageIdRef.current = null;
        setActiveThread(res.data.thread);
        setMessages(res.data.messages);
        setHasMoreMessages(Boolean(res.data.hasMore));
        fetchThreads();
      }
    } catch (err) {
      console.error(err);
    }
  }, [fetchThreads]);

  const targetUserId = prefillUserId || location.state?.prefillUserId;

  useEffect(() => {
    if (targetUserId) {
      loadThreadByUserId(targetUserId);
    }
  }, [targetUserId, loadThreadByUserId]);

  const handleSendMessage = () => {
    if (!newMessage.trim() || !activeThread) return;
    
    const msgData = {
      threadId: activeThread._id,
      sender: currentUserId, 
      text: newMessage,
      replyTo: replyingTo?._id || null
    };
    
    socket.emit('send_message', msgData);
    setNewMessage('');
    setReplyingTo(null);
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file || !activeThread) return;

    const formData = new FormData();
    formData.append('image', file);

    try {
      const res = await axiosInstance.post(`${api}/chat/upload`, formData, {
        headers: { 
          'Content-Type': 'multipart/form-data'
        }
      });
      if (res.data.success) {
        socket.emit('send_message', {
          threadId: activeThread._id,
          sender: currentUserId,
          imageUrl: res.data.imageUrl
        });
      }
    } catch (err) {
      console.error('Upload failed', err);
    }
  };

  const handleChannelChange = (channelId) => {
    const channel = channels.find(c => c._id === channelId);
    if (channel) {
      form.setFieldsValue({ dealPrice: channel.price });
    }
  };

  const handleCreateDealSubmit = async (values) => {
    try {
      const res = await axiosInstance.post(`${api}/admin/deals`, {
        channelId: values.channelId,
        buyerId: values.buyerId,
        dealPrice: values.dealPrice
      });

      if (res.data.success) {
        message.success('Escrow Deal created and dispatched successfully!');
        setCreateModalVisible(false);
        form.resetFields();
        fetchDeals(); // Refresh deals
      }
    } catch (err) {
      console.error('Error creating deal:', err);
      message.error(err.response?.data?.message || 'Failed to create deal');
    }
  };

  const openCreateModal = () => {
    form.resetFields();
    setChannels([]);
    setCreateModalVisible(true);
  };

  const handlePaymentOverride = async (dealId, paymentStatus) => {
    try {
      const res = await axiosInstance.patch(`${api}/admin/deals/${dealId}/payment`, { payment: paymentStatus });
      if (res.data.success) {
        setSelectedDeal(res.data.deal);
        fetchDeals();
        message.success(`Payment status updated to ${paymentStatus.toUpperCase()}`);
      }
    } catch (err) {
      console.error(err);
      message.error('Failed to update payment status');
    }
  };

  const filteredThreads = threads.filter(t => {
    const p = t.participants?.find(p => p._id !== currentUserId && p !== currentUserId);
    return p?.name?.toLowerCase().includes(searchChat.toLowerCase()) || 
           p?.email?.toLowerCase().includes(searchChat.toLowerCase()) ||
           (searchChat.replace(/\D/g, '').length >= 3 && p?.mobile?.replace(/\D/g, '').includes(searchChat.replace(/\D/g, '')));
  });

  const filteredDeals = deals.filter(deal => 
    deal.channel?.name?.toLowerCase().includes(searchDeal.toLowerCase()) ||
    deal.buyer?.name?.toLowerCase().includes(searchDeal.toLowerCase())
  );

  return (
    <div className={`flex flex-col justify-center items-center bg-gradient-to-br from-[#f5f5f5] via-[#ffffff] to-[#fafafa] dark:bg-gradient-to-br dark:from-[#070312] dark:via-[#110824] dark:to-[#0D071C] font-sans ${isEmbedded ? 'w-full h-full p-0 bg-transparent dark:bg-transparent' : 'min-h-screen pt-[100px] pb-10 px-4 sm:px-6 lg:px-8'}`}>
      <SEOHead title="Admin Chat | SocialSwap" noIndex={true} />

      {/* ── Live in-app notification toasts ─────────────────────────────────
          These fire immediately via global_notification socket event,
          even before any thread is opened. Stack from top-right. */}
      <div style={{
        position: 'fixed', top: 80, right: 20,
        zIndex: 99999, display: 'flex', flexDirection: 'column', gap: 10,
        pointerEvents: 'none'
      }}>
        {liveToasts.map(toast => (
          <div
            key={toast.id}
            onClick={() => {
              // Find the thread and open it
              const thread = threads.find(t => t._id === toast.threadId);
              if (thread) loadThread(thread);
              setLiveToasts(prev => prev.filter(t => t.id !== toast.id));
            }}
            style={{ pointerEvents: 'auto', cursor: 'pointer' }}
            className="flex items-start gap-3 bg-[#1e1040] border border-purple-700/60 text-white
                       rounded-2xl shadow-2xl px-4 py-3 max-w-[300px] w-[300px]
                       animate-fade-in hover:bg-[#2a1860] transition-colors"
          >
            {/* Avatar */}
            <div className="w-9 h-9 rounded-full bg-purple-600 flex items-center justify-center
                            font-bold text-sm shrink-0 uppercase shadow-md">
              {toast.senderName.charAt(0)}
            </div>
            {/* Content */}
            <div className="flex-1 min-w-0">
              <div className="flex justify-between items-center mb-0.5">
                <span className="font-semibold text-sm text-purple-200 truncate">
                  {toast.senderName}
                </span>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    setLiveToasts(prev => prev.filter(t => t.id !== toast.id));
                  }}
                  className="ml-2 text-gray-500 hover:text-white text-xs shrink-0"
                >✕</button>
              </div>
              <p className="text-xs text-gray-300 truncate">{toast.preview}</p>
              <p className="text-[10px] text-purple-400 mt-1 font-medium">Tap to open chat →</p>
            </div>
          </div>
        ))}
      </div>

      {/* Mobile Tab Navigation */}
      <div className={`w-full max-w-7xl flex md:hidden mb-4 bg-white dark:bg-[#18112e] rounded-xl p-1 border border-gray-200 dark:border-purple-900/30 shadow-sm ${isEmbedded ? 'hidden' : 'flex'}`}>
        <button
          onClick={() => setMobileTab('chat')}
          className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all ${
            mobileTab === 'chat' 
              ? 'bg-[#7C3AED] text-white shadow-md' 
              : 'text-gray-600 dark:text-gray-500 hover:bg-gray-50 dark:hover:bg-[#231542]'
          }`}
        >
          Chats
        </button>
        <button
          onClick={() => setMobileTab('deals')}
          className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all ${
            mobileTab === 'deals' 
              ? 'bg-[#7C3AED] text-white shadow-md' 
              : 'text-gray-600 dark:text-gray-500 hover:bg-gray-50 dark:hover:bg-[#231542]'
          }`}
        >
          Escrow Deals
        </button>
      </div>

      <div className={`w-full max-w-7xl flex flex-col md:flex-row gap-6 ${isEmbedded ? 'h-[75vh]' : 'h-[80vh]'}`}>
        
        {/* Left Pane: Chats */}
        <div className={`${mobileTab === 'chat' ? 'flex' : 'hidden'} md:flex flex-1 bg-white dark:bg-[#18112e] rounded-[20px] shadow-lg border border-gray-200 dark:border-purple-900/30 overflow-hidden flex-col relative`}>
          {/* Header */}
          <div className="px-6 py-4 bg-gradient-to-r from-[#7C3AED] to-[#A855F7] dark:from-[#6D28D9] dark:to-[#9333EA] flex items-center justify-between shadow-sm z-10">
            <div className="flex items-center">
              {activeThread && (
                <button onClick={() => setActiveThread(null)} className="mr-3 text-white hover:bg-purple-700 dark:hover:bg-purple-900/50 p-1 rounded-lg transition-colors">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"></path></svg>
                </button>
              )}
              {activeThread ? (
                (() => {
                  const activeParticipant = activeThread.participants?.find(p => p._id !== currentUserId && p !== currentUserId);
                  return (
                    <div 
                      onClick={() => activeParticipant?._id && navigate(`/admin/user-profile/${activeParticipant._id}`)}
                      className="flex items-center cursor-pointer hover:opacity-90 transition-opacity"
                      title="Click to view user profile, contact number & seller channels"
                    >
                      <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center text-white font-bold text-sm mr-3 overflow-hidden shrink-0 border border-white/30 shadow-sm">
                        {activeParticipant?.avatar ? (
                          <img src={activeParticipant.avatar} alt="" className="w-full h-full object-cover" />
                        ) : (
                          activeParticipant?.name?.charAt(0) || 'U'
                        )}
                      </div>
                      <div>
                        <span className="font-semibold text-white text-sm block leading-tight hover:underline">
                          {activeParticipant?.name || 'User'}
                        </span>
                        <span className="text-[10px] text-purple-200 block">
                          View profile & channels →
                        </span>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="flex items-center">
                  <svg className="w-5 h-5 text-white mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"></path>
                  </svg>
                  <span className="font-semibold text-white">Chats</span>
                </div>
              )}
            </div>
            {activeThread && (() => {
              const activeParticipant = activeThread.participants?.find(p => p._id !== currentUserId && p !== currentUserId);
              const mobile = activeParticipant?.mobile;
              if (!mobile) {
                return (
                  <span className="text-[11px] text-purple-100 bg-white/10 border border-white/20 rounded-full px-3 py-1 shrink-0" title="The buyer is asked for a number the next time they open chat">
                    No phone yet
                  </span>
                );
              }
              const whatsappNumber = activeParticipant?.whatsapp || mobile;
              const waDigits = whatsappNumber.replace(/\D/g, '');
              return (
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  <span className="hidden lg:inline text-xs text-white/90 font-medium">{mobile}</span>
                  <a
                    href={`tel:${mobile}`}
                    title={`Call ${mobile}`}
                    aria-label={`Call ${activeParticipant?.name || 'buyer'}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-[#7C3AED] hover:text-[#6D28D9] text-xs font-bold shadow-sm hover:shadow transition-shadow"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.95.68l1.5 4.49a1 1 0 01-.5 1.21l-2.26 1.13a11.04 11.04 0 005.52 5.52l1.13-2.26a1 1 0 011.21-.5l4.49 1.5a1 1 0 01.68.95V19a2 2 0 01-2 2h-1C9.72 21 3 14.28 3 6V5z" /></svg>
                    Call
                  </a>
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`WhatsApp ${whatsappNumber}`}
                    aria-label={`WhatsApp ${activeParticipant?.name || 'buyer'}`}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#25D366] text-white hover:text-white shadow-sm hover:shadow transition-shadow"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.04 21.5a9.45 9.45 0 01-4.82-1.32l-.35-.2-3.58.94.96-3.49-.23-.36a9.44 9.44 0 01-1.45-5.04c0-5.22 4.25-9.47 9.48-9.47 2.53 0 4.91.99 6.7 2.78a9.42 9.42 0 012.77 6.7c0 5.22-4.25 9.46-9.47 9.46zm8.06-17.53A11.33 11.33 0 0012.04.63C5.76.63.65 5.74.65 12.02c0 2 .52 3.96 1.52 5.69L.55 23.6l6.04-1.58a11.36 11.36 0 005.44 1.39c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.05z" /></svg>
                  </a>
                </div>
              );
            })()}
          </div>

          {!activeThread ? (
            // Chat List View
            <>
              <div className="p-4 border-b border-gray-100 dark:border-purple-900/30 bg-white dark:bg-[#18112e]">
                <div className="relative">
                  <input 
                    type="text" 
                    placeholder="Search chats..." 
                    value={searchChat}
                    onChange={(e) => setSearchChat(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-gray-50 dark:bg-[#231542] border border-gray-200 dark:border-purple-900/40 rounded-xl focus:border-[#7C3AED] dark:focus:border-[#A855F7] focus:bg-white dark:focus:bg-[#1A1035] outline-none transition-all text-sm text-gray-800 dark:text-gray-200 placeholder-gray-500 dark:placeholder-gray-500" 
                  />
                  <svg className="absolute left-3.5 top-3 text-gray-500 dark:text-gray-500 w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2 bg-white dark:bg-[#18112e]">
                {filteredThreads.map(thread => {
                  const unreadCount = thread.lastMessage && !thread.lastMessage.read && thread.lastMessage.sender?._id !== currentUserId && thread.lastMessage.sender !== currentUserId ? 1 : 0;
                  const participant = thread.participants?.find(p => p._id !== currentUserId && p !== currentUserId);
                  return (
                  <div 
                    key={thread._id} 
                    onClick={() => {
                      loadThread(thread);
                      if (unreadCount > 0 && socket) {
                         socket.emit('mark_read', { threadId: thread._id, userId: currentUserId });
                         setThreads(prev => prev.map(t => t._id === thread._id ? {...t, lastMessage: t.lastMessage ? {...t.lastMessage, read: true} : t.lastMessage, messages: t.messages ? t.messages.map(m => ({...m, read: true})) : undefined} : t));
                      }
                    }}
                    className="flex items-center p-3 mb-1 cursor-pointer hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded-xl transition-colors border-b border-gray-50 dark:border-purple-900/10 last:border-0 group relative"
                  >
                    <div 
                      onClick={(e) => {
                        e.stopPropagation();
                        if (participant?._id) {
                          navigate(`/admin/user-profile/${participant._id}`);
                        }
                      }}
                      title="Click DP to view user profile, contact info & seller channels"
                      className="w-12 h-12 bg-purple-100 dark:bg-purple-900/40 rounded-full flex items-center justify-center text-[#7C3AED] dark:text-[#A855F7] font-bold text-lg mr-4 uppercase shrink-0 hover:ring-2 hover:ring-[#7C3AED] hover:scale-105 transition-all shadow-sm z-10 cursor-pointer overflow-hidden"
                    >
                      {participant?.avatar ? (
                        <img src={participant.avatar} alt="" className="w-full h-full object-cover rounded-full" />
                      ) : (
                        participant?.name?.charAt(0) || 'U'
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline mb-1">
                        <h3 className="font-semibold text-gray-900 dark:text-white truncate">{participant?.name || 'User'}</h3>
                        <span className="text-[11px] text-gray-500 dark:text-gray-500 shrink-0 ml-2">
                          {new Date(thread.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-sm text-gray-600 dark:text-gray-300 truncate pr-6">{participant?.email}</p>
                      {participant?.mobile && (
                        <a
                          href={`tel:${participant.mobile}`}
                          onClick={(e) => e.stopPropagation()}
                          title={`Call ${participant.mobile}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#7C3AED] dark:text-[#A855F7] mt-0.5"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.95.68l1.5 4.49a1 1 0 01-.5 1.21l-2.26 1.13a11.04 11.04 0 005.52 5.52l1.13-2.26a1 1 0 011.21-.5l4.49 1.5a1 1 0 01.68.95V19a2 2 0 01-2 2h-1C9.72 21 3 14.28 3 6V5z" /></svg>
                          {participant.mobile}
                        </a>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <div className="absolute right-4 top-1/2 -translate-y-1/2 bg-[#F83758] text-white text-xs font-bold w-5 h-5 flex items-center justify-center rounded-full shadow-md">
                        {unreadCount}
                      </div>
                    )}
                  </div>
                )})}
              </div>
            </>
          ) : (
            // Active Chat View
            <div className="flex flex-col h-full overflow-hidden bg-gray-50/50 dark:bg-transparent">

              <div
                ref={chatContainerRef}
                onScroll={(e) => { if (e.currentTarget.scrollTop < 150) loadOlderMessages(); }}
                className="flex-1 overflow-y-auto p-5 pt-16 pb-32 space-y-5 bg-gray-50/50 dark:bg-transparent relative"
              >
                {loadingOlder && (
                  <div className="text-center text-xs text-gray-500 dark:text-gray-400">Loading older messages…</div>
                )}
                {messages.map((msg, idx) => {
                  const isAdmin = msg.sender?.role === 'admin' || msg.sender === currentUserId;
                  
                  return (
                    <div key={msg._id || idx} id={`msg-${msg._id}`} className={`flex ${isAdmin ? 'justify-end' : 'justify-start'} group/msg relative mb-5`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-3 pb-2 shadow-sm relative ${
                        isAdmin 
                        ? 'bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-white rounded-br-sm' 
                        : 'bg-white dark:bg-[#231542] border border-gray-100 dark:border-purple-900/20 text-gray-800 dark:text-gray-200 rounded-bl-sm'
                      }`}>
                        {msg.replyTo && (
                          <div 
                            className="mb-2 p-2 rounded bg-black/10 dark:bg-white/10 text-xs border-l-2 border-purple-400 cursor-pointer hover:bg-black/20 dark:hover:bg-white/20 transition-colors"
                            onClick={() => {
                              const target = document.getElementById(`msg-${msg.replyTo._id}`);
                              if (target) {
                                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                target.classList.add('opacity-50', 'scale-95', 'transition-all');
                                setTimeout(() => target.classList.remove('opacity-50', 'scale-95', 'transition-all'), 300);
                              }
                            }}
                          >
                            <div className="font-bold mb-1 opacity-75">{msg.replyTo.sender?.name || 'User'}</div>
                            <div className="truncate opacity-75">{msg.replyTo.text || 'Attachment/Card'}</div>
                          </div>
                        )}
                        {msg.mediaUrl && (
                          <img src={msg.mediaUrl} alt="Attachment" loading="lazy" decoding="async" className="rounded-lg mb-2 w-full object-cover max-h-64 cursor-pointer" onClick={() => window.open(msg.mediaUrl, '_blank')} />
                        )}
                        {msg.text && <p className={`text-[13.5px] md:text-[14.5px] leading-relaxed pr-6 break-words whitespace-pre-wrap ${isAdmin ? 'text-white' : 'text-gray-800 dark:text-gray-200'}`}>{msg.text}</p>}
                        
                        {(msg.isChannelCard || msg.type === 'channel') && msg.channelId && (
                          <div className="mt-3 p-3 bg-white dark:bg-[#18112e] rounded-xl border border-purple-200 dark:border-purple-800/40 shadow-sm flex items-center gap-3 cursor-pointer hover:shadow-md transition-shadow" onClick={() => navigate(`/channel/${msg.channelId._id || msg.channelId}`)}>
                            <img src={msg.channelId.imageUrls?.[0] || 'https://via.placeholder.com/80'} loading="lazy" decoding="async" className="w-16 h-16 rounded-lg object-cover" alt="channel" />
                            <div className="flex-1 overflow-hidden">
                              <h4 className="font-bold text-xs md:text-sm text-gray-900 dark:text-white truncate">{msg.channelId.name || 'Unknown Channel'}</h4>
                              <p className="text-[10px] md:text-[11px] text-gray-600 dark:text-gray-300 mt-1">{msg.channelId.category} • {msg.channelId.subscriberCount?.toLocaleString()} subs</p>
                              <p className="text-xs md:text-sm font-bold text-purple-600 dark:text-purple-400 mt-1">{formatINR(msg.channelId.price)}</p>
                            </div>
                          </div>
                        )}

                        {msg.type === 'service' && <ServiceChatCard service={msg.serviceId} />}

                        {(msg.isDealCard || msg.type === 'deal') && msg.dealId && (
                          <div className="mt-3 p-4 bg-white dark:bg-[#18112e] rounded-xl border border-gray-200 dark:border-purple-800/40 shadow-sm text-gray-800 dark:text-gray-200 relative overflow-hidden">
                            <div className="absolute top-0 left-0 w-1 h-full bg-gradient-to-b from-[#7C3AED] to-[#A855F7]"></div>
                            <h4 className="font-bold text-sm md:text-base text-gray-900 dark:text-white mb-2 pl-2">Escrow Deal Issued</h4>
                        <div className="space-y-1 mb-2 bg-gray-50 dark:bg-[#231542] p-3 rounded-lg border border-gray-100 dark:border-purple-900/20 text-xs md:text-[13px]">
                              <p className="flex justify-between"><span className="text-gray-600 dark:text-gray-300">Status:</span> <span className={`font-semibold uppercase ${msg.dealId.status === 'accepted' ? 'text-green-600 dark:text-green-400' : msg.dealId.status === 'rejected' ? 'text-red-500 dark:text-red-400' : 'text-yellow-600 dark:text-yellow-400'}`}>{msg.dealId.status}</span></p>
                              {msg.dealId.payment && <p className="flex justify-between"><span className="text-gray-600 dark:text-gray-300">Payment:</span> <span className={`font-semibold uppercase ${msg.dealId.payment === 'paid' ? 'text-green-600 dark:text-green-400' : 'text-gray-600 dark:text-gray-300'}`}>{msg.dealId.payment}</span></p>}
                              <p className="flex justify-between"><span className="text-gray-600 dark:text-gray-300">Price:</span> <span className="font-bold text-[#7C3AED] dark:text-[#A855F7]">{formatINR(msg.dealId.dealPrice || msg.dealId.price)}</span></p>
                            </div>
                          </div>
                        )}

                        <div className={`flex items-center justify-end mt-1 space-x-1 ${isAdmin ? 'text-purple-200' : 'text-gray-500 dark:text-gray-500'} text-[10px]`}>
                          <span>{new Date(msg.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {isAdmin && <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>}
                        </div>

                        {msg.reactions && msg.reactions.length > 0 && (
                          <div className={`absolute -bottom-3 right-4 bg-white dark:bg-[#1E1E1E] border border-gray-200 dark:border-gray-700 rounded-full px-1.5 py-0.5 shadow-sm flex items-center z-10 scale-90 text-gray-800 dark:text-gray-200`}>
                            {msg.reactions.map((r, i) => (
                              <span key={i} className="text-[13px]" title={r.user?.name}>{r.reaction}</span>
                            ))}
                          </div>
                        )}

                        <div className={`absolute top-2 right-2 opacity-0 group-hover/msg:opacity-100 flex items-center space-x-1 transition-opacity z-20 ${isAdmin ? 'bg-purple-800/80' : 'bg-white/90 dark:bg-gray-800/90'} rounded-lg p-0.5 shadow-sm backdrop-blur-sm`}>
                          <button 
                            className="msg-action-btn p-1 rounded-md hover:bg-black/20 dark:hover:bg-white/20 transition-colors text-gray-700 dark:text-gray-300"
                            style={{ color: isAdmin ? 'white' : '' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveEmojiId(activeEmojiId === msg._id ? null : msg._id);
                              setActiveMenuId(null);
                            }}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14.828 14.828a4 4 0 01-5.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                          </button>
                          <button 
                            className="msg-action-btn p-1 rounded-md hover:bg-black/20 dark:hover:bg-white/20 transition-colors text-gray-700 dark:text-gray-300"
                            style={{ color: isAdmin ? 'white' : '' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuId(activeMenuId === msg._id ? null : msg._id);
                              setActiveEmojiId(null);
                            }}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
                          </button>
                        </div>

                        {activeEmojiId === msg._id && (
                          <div className={`msg-popup absolute -top-12 z-[60] bg-[#1E1E1E] text-white rounded-full shadow-xl flex items-center px-3 py-1.5 space-x-2 border border-gray-600 w-max max-w-none ${isAdmin ? 'right-0' : 'left-0'}`}>
                            {['👍', '❤️', '😂', '😮', '😢', '🙏'].map(emoji => (
                              <button 
                                key={emoji} 
                                className="hover:scale-125 transition-transform text-xl flex-shrink-0"
                                onClick={() => {
                                  socket.emit('add_reaction', { messageId: msg._id, userId: currentUserId, reaction: emoji });
                                  setActiveEmojiId(null);
                                }}
                              >
                                {emoji}
                              </button>
                            ))}
                            <button 
                              className="hover:scale-110 transition-transform text-lg text-gray-500 font-bold ml-1 flex items-center justify-center w-7 h-7 rounded-full bg-white/10 flex-shrink-0"
                              onClick={() => {
                                setShowFullPickerId(msg._id);
                                setActiveEmojiId(null);
                              }}
                            >
                              +
                            </button>
                          </div>
                        )}

                        {showFullPickerId === msg._id && (
                          <div className={`msg-popup absolute bottom-10 z-[70] bg-[#1E1E1E] rounded-xl shadow-2xl ${isAdmin ? 'right-0' : 'left-0'}`}>
                            <EmojiPicker 
                              theme="dark"
                              onEmojiClick={(emojiData) => {
                                socket.emit('add_reaction', { messageId: msg._id, userId: currentUserId, reaction: emojiData.emoji });
                                setShowFullPickerId(null);
                              }}
                            />
                          </div>
                        )}

                        {activeMenuId === msg._id && (
                          <div className={`msg-popup absolute top-10 z-[60] bg-[#1E1E1E] text-gray-200 rounded-lg shadow-xl w-32 border border-gray-600 py-1 overflow-hidden ${isAdmin ? 'right-0' : 'right-0'}`}>
                            <button 
                              className="w-full text-left px-4 py-2 hover:bg-gray-700 text-sm flex items-center transition-colors"
                              onClick={() => { setReplyingTo(msg); setActiveMenuId(null); }}
                            >
                              <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"></path></svg> Reply
                            </button>
                            <button 
                              className="w-full text-left px-4 py-2 hover:bg-gray-700 text-sm flex items-center transition-colors"
                              onClick={() => { navigator.clipboard.writeText(msg.text || ''); setActiveMenuId(null); message.success('Copied!'); }}
                            >
                              <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg> Copy
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <div className="p-3 bg-white dark:bg-[#18112e] border-t border-gray-100 dark:border-purple-900/30 flex flex-col">
                {replyingTo && (
                  <div className="flex items-center justify-between bg-gray-50 dark:bg-[#231542] p-2 mb-2 rounded border border-gray-200 dark:border-purple-900/40">
                    <div className="text-xs text-gray-600 dark:text-gray-300 truncate flex-1 pr-4">
                      <span className="font-bold mr-2 text-purple-600 dark:text-purple-400">Replying to {replyingTo.sender?.name || 'User'}:</span>
                      {replyingTo.text || 'Attachment/Card'}
                    </div>
                    <button onClick={() => setReplyingTo(null)} className="text-gray-500 hover:text-red-500">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>
                  </div>
                )}
                <div className="flex items-center space-x-2 bg-gray-50 dark:bg-[#231542] p-1.5 rounded-full border border-gray-200 dark:border-purple-900/40 focus-within:border-purple-400 dark:focus-within:border-purple-600 focus-within:ring-2 focus-within:ring-purple-50 dark:focus-within:ring-purple-900/20 transition-all">
                  <input type="file" ref={fileInputRef} onChange={handleImageUpload} className="hidden" accept="image/*" />
                  <button onClick={() => fileInputRef.current.click()} className="w-10 h-10 flex items-center justify-center text-gray-600 dark:text-gray-300 hover:text-[#7C3AED] dark:hover:text-[#A855F7] hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded-full transition-colors">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
                  </button>
                  <input 
                    type="text"
                    className="flex-1 bg-transparent border-none focus:ring-0 text-gray-800 dark:text-white text-[14.5px] px-2 outline-none placeholder-gray-500 dark:placeholder-gray-500"
                    placeholder="Type to user..."
                    value={newMessage}
                    onChange={(e) => setNewMessage(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                  />
                  <button onClick={handleSendMessage} disabled={!newMessage.trim()} className="w-10 h-10 flex items-center justify-center bg-gradient-to-r from-[#7C3AED] to-[#A855F7] disabled:opacity-50 disabled:from-gray-400 disabled:to-gray-400 dark:disabled:from-gray-700 dark:disabled:to-gray-700 hover:shadow-lg hover:shadow-purple-500/20 rounded-full text-white transition-all">
                    <svg className="w-4 h-4 transform rotate-45 -ml-0.5 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"></path></svg>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Pane: Deals */}
        <div className={`${mobileTab === 'deals' ? 'flex' : 'hidden'} md:flex flex-1 bg-white dark:bg-[#18112e] rounded-[20px] shadow-lg border border-gray-200 dark:border-purple-900/30 overflow-hidden flex-col relative`}>
          {/* Header */}
          <div className="px-6 py-4 bg-gradient-to-r from-[#7C3AED] to-[#A855F7] dark:from-[#6D28D9] dark:to-[#9333EA] flex items-center justify-between shadow-sm z-10">
            <div className="flex items-center">
              <svg className="w-5 h-5 text-white mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
              </svg>
              <span className="font-semibold text-white">Escrow Deals</span>
            </div>
            
            <div className="flex space-x-2">
              <button 
                onClick={openCreateModal}
                className="px-4 py-1.5 text-xs font-bold rounded-md bg-white text-[#7C3AED] hover:bg-gray-100 transition-colors shadow-sm"
              >
                + Create New Deal
              </button>
            </div>
          </div>
              {/* Search Bar */}
              <div className="p-4 border-b border-gray-100 dark:border-purple-900/30 bg-white dark:bg-[#18112e]">
                <div className="relative">
                  <input 
                    type="text" 
                    placeholder="Search deals..." 
                    value={searchDeal}
                    onChange={(e) => setSearchDeal(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-gray-50 dark:bg-[#231542] border border-gray-200 dark:border-purple-900/40 rounded-xl focus:border-[#7C3AED] dark:focus:border-[#A855F7] focus:bg-white dark:focus:bg-[#1A1035] outline-none transition-all text-sm text-gray-800 dark:text-gray-200 placeholder-gray-500 dark:placeholder-gray-500" 
                  />
                  <svg className="absolute left-3.5 top-3 text-gray-500 dark:text-gray-500 w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
                </div>
              </div>

              {/* Deals List */}
              <div className="flex-1 overflow-y-auto p-4 bg-gray-50/50 dark:bg-transparent space-y-4">
            {filteredDeals.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-gray-500 dark:text-gray-500 mt-10">
                <svg className="w-12 h-12 mb-2 text-gray-300 dark:text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"></path></svg>
                <p>No deals found</p>
              </div>
            ) : (
              filteredDeals.map(deal => (
                <div key={deal._id} className="bg-white dark:bg-[#231542] p-5 rounded-xl border border-gray-200 dark:border-purple-900/30 shadow-sm hover:shadow-md dark:shadow-none dark:hover:border-purple-700/50 transition-all relative overflow-hidden group">
                  <div className={`absolute left-0 top-0 w-1 h-full ${deal.status === 'accepted' ? 'bg-green-500' : deal.status === 'rejected' ? 'bg-red-500' : 'bg-gradient-to-b from-[#7C3AED] to-[#A855F7]'}`}></div>
                  
                  <div className="flex justify-between items-start mb-3">
                    <h4 className="font-bold text-gray-900 dark:text-white truncate pr-4">{deal.channel?.name || 'Unknown Channel'}</h4>
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                      deal.status === 'accepted' ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400' : 
                      deal.status === 'rejected' ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400' : 
                      'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400'
                    }`}>
                      {deal.status}
                    </span>
                  </div>
                  
                  <div className="flex justify-between items-end">
                    <div className="text-sm text-gray-600 dark:text-gray-300">
                      <p className="mb-1">Buyer: <span className="font-medium text-gray-700 dark:text-gray-300">{deal.buyer?.name || 'Unknown'}</span></p>
                      <p className="mb-1">Payment: <span className={`font-semibold uppercase ${deal.payment === 'paid' ? 'text-green-500' : 'text-gray-500'}`}>{deal.payment || 'NOT PAID'}</span></p>
                      <p>Date: {new Date(deal.createdAt).toLocaleDateString()}</p>
                    </div>
                    <div className="text-xl font-bold text-gray-900 dark:text-white">
                      {formatINR(deal.dealPrice || deal.price)}
                    </div>
                  </div>

                  <div className="mt-3 pt-3 border-t border-gray-100 dark:border-purple-900/20">
                    <button 
                      onClick={() => { setSelectedDeal(deal); setIsDealModalVisible(true); }} 
                      className="w-full text-center text-sm font-semibold text-[#7C3AED] dark:text-[#A855F7] hover:text-purple-700 dark:hover:text-purple-300 transition-colors"
                    >
                      View Full Details
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        
      </div>

      {/* Admin Deal Details Modal */}
      <Modal
        title={<div className="font-bold text-lg text-gray-900 dark:text-white flex items-center gap-2"><svg className="w-5 h-5 text-[#7C3AED]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path></svg> Deal Administration</div>}
        open={isDealModalVisible}
        onCancel={() => {
          setIsDealModalVisible(false);
          setSelectedDeal(null);
        }}
        footer={null}
        className="dark:bg-gray-800"
      >
        {selectedDeal && (
          <div className="space-y-4 pt-2">
            <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
              <h4 className="font-bold text-gray-900 dark:text-white mb-3">Channel Details</h4>
              <p className="flex justify-between mb-1 text-sm"><span className="text-gray-600 dark:text-gray-300">Name:</span> <span className="font-medium text-gray-800 dark:text-gray-200">{selectedDeal.channel?.name || 'N/A'}</span></p>
              <p className="flex justify-between mb-1 text-sm"><span className="text-gray-600 dark:text-gray-300">Deal Price:</span> <span className="font-bold text-[#7C3AED] dark:text-[#A855F7]">{formatINR(selectedDeal.dealPrice || selectedDeal.price)}</span></p>
              <p className="flex justify-between mb-1 text-sm"><span className="text-gray-600 dark:text-gray-300">Buyer:</span> <span className="text-gray-800 dark:text-gray-200">{selectedDeal.buyer?.name} ({selectedDeal.buyer?.email})</span></p>
            </div>

            <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
              <h4 className="font-bold text-gray-900 dark:text-white mb-3">Status</h4>
              <p className="flex justify-between mb-1 text-sm"><span className="text-gray-600 dark:text-gray-300">Deal Status:</span> <span className={`font-semibold uppercase ${selectedDeal.status === 'accepted' ? 'text-green-500' : selectedDeal.status === 'rejected' ? 'text-red-500' : 'text-yellow-600'}`}>{selectedDeal.status}</span></p>
              <p className="flex justify-between mb-1 text-sm"><span className="text-gray-600 dark:text-gray-300">Payment Status:</span> <span className={`font-semibold uppercase ${selectedDeal.payment === 'paid' ? 'text-green-500' : 'text-gray-500'}`}>{selectedDeal.payment || 'NOT PAID'}</span></p>
              <p className="flex justify-between text-sm"><span className="text-gray-600 dark:text-gray-300">Created:</span> <span className="text-gray-800 dark:text-gray-200">{new Date(selectedDeal.createdAt).toLocaleString()}</span></p>
            </div>

            <div className="bg-purple-50 dark:bg-purple-900/20 p-4 rounded-xl border border-purple-100 dark:border-purple-900/40 mt-4">
              <h4 className="font-bold text-purple-900 dark:text-purple-100 mb-3 text-sm">Admin Controls</h4>
              <label className="block text-xs font-semibold text-purple-700 dark:text-purple-300 mb-1.5">Override Payment Status</label>
              <select
                value={selectedDeal.payment || 'notpaid'}
                onChange={(e) => handlePaymentOverride(selectedDeal._id, e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-[#231542] border border-purple-200 dark:border-purple-800 rounded-lg text-sm outline-none focus:border-purple-500 transition-colors cursor-pointer"
              >
                <option value="notpaid">NOT PAID</option>
                <option value="pending">PENDING</option>
                <option value="paid">PAID</option>
              </select>
              <p className="text-[11px] text-purple-600 dark:text-purple-400 mt-2">Only Admins can manually update payment status. This will override the gateway.</p>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Deal Modal */}
      <Modal
        title={
          <div className="font-bold text-lg text-gray-900 dark:text-white">Create New Escrow Deal</div>
        }
        open={createModalVisible}
        onCancel={() => setCreateModalVisible(false)}
        footer={null}
        destroyOnClose
        className="dark:bg-gray-800"
      >
        <Form 
          form={form} 
          layout="vertical" 
          onFinish={handleCreateDealSubmit}
          className="mt-4"
        >
          <div className="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-lg border border-blue-100 dark:border-blue-800/40 mb-4">
            <p className="text-sm text-blue-800 dark:text-blue-300">
              This wizard will dispatch a deal card to both the Buyer's and Seller's chat threads.
            </p>
          </div>

          <Form.Item 
            name="sellerId" 
            label={<span className="text-gray-700 dark:text-gray-300 font-semibold">1. Select Seller</span>}
            rules={[{ required: true, message: 'Please select a seller' }]}
          >
            <Select 
              showSearch
              placeholder="Search and select seller..."
              optionFilterProp="children"
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
              options={users.map(u => ({ value: u._id, label: `${u.name} (${u.email})` }))}
              onChange={() => {
                form.setFieldsValue({ channelId: undefined, dealPrice: undefined });
              }}
              className="w-full"
            />
          </Form.Item>

          <Form.Item 
            name="channelId" 
            label={<span className="text-gray-700 dark:text-gray-300 font-semibold">2. Select Channel</span>}
            rules={[{ required: true, message: 'Please select a channel' }]}
            tooltip="Only channels owned by the selected Seller are shown."
          >
            <Select 
              showSearch
              placeholder="Search and select channel..."
              disabled={!selectedSellerId}
              optionFilterProp="children"
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
              options={channels.map(c => ({ value: c._id, label: `${c.name} - ${formatINR(c.price)}` }))}
              onChange={handleChannelChange}
              className="w-full"
            />
          </Form.Item>

          <Form.Item 
            name="buyerId" 
            label={<span className="text-gray-700 dark:text-gray-300 font-semibold">3. Select Buyer</span>}
            rules={[{ required: true, message: 'Please select a buyer' }]}
          >
            <Select 
              showSearch
              placeholder="Search and select buyer..."
              optionFilterProp="children"
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
              options={users.filter(u => u._id !== selectedSellerId).map(u => ({ value: u._id, label: `${u.name} (${u.email})` }))}
              className="w-full"
            />
          </Form.Item>

          <Form.Item 
            name="dealPrice" 
            label={<span className="text-gray-700 dark:text-gray-300 font-semibold">4. Negotiated Deal Price (₹)</span>}
            rules={[{ required: true, message: 'Please enter the deal price' }]}
          >
            <InputNumber 
              className="w-full"
              placeholder="0.00"
              prefix="₹"
              min={0}
              size="large"
            />
          </Form.Item>

          <Form.Item className="mb-0 mt-6">
            <button 
              type="submit" 
              className="w-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] hover:from-[#6D28D9] hover:to-[#7E22CE] text-white py-3.5 rounded-xl font-bold transition shadow-md shadow-purple-500/20 text-sm"
            >
              Dispatch Escrow Deal
            </button>
          </Form.Item>
        </Form>
      </Modal>

    </div>
  );
};

export default AdminChat;
