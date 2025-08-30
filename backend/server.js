// server.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: ["http://localhost:8080", "http://127.0.0.1:8080", "http://localhost:3000"],
        methods: ["GET", "POST"],
        allowedHeaders: ["my-custom-header"],
        credentials: true
    },
    pingTimeout: 60000,
    pingInterval: 25000
});

// Middleware
app.use(cors({
    origin: ["http://localhost:8080", "http://127.0.0.1:8080", "http://localhost:3000"],
    credentials: true
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Store active users and their data
const activeUsers = new Map();
const userSockets = new Map();
const chatRooms = new Map();
const typingUsers = new Map();

// Enhanced user status tracking
class UserStatus {
    constructor(userId, socketId) {
        this.userId = userId;
        this.socketId = socketId;
        this.isOnline = true;
        this.lastSeen = new Date();
        this.status = 'online'; // online, away, busy, offline
        this.currentChat = null;
        this.isTyping = false;
    }

    updateLastSeen() {
        this.lastSeen = new Date();
    }

    setStatus(status) {
        this.status = status;
        this.updateLastSeen();
    }

    setCurrentChat(chatId) {
        this.currentChat = chatId;
    }
}

// Socket.io connection handling
io.on('connection', (socket) => {
    console.log(`New client connected: ${socket.id}`);

    // User joins the chat system
    socket.on('join', (userId) => {
        console.log(`User joined: ${userId}`);
        
        try {
            // Remove user from any previous sessions
            if (activeUsers.has(userId)) {
                const oldSocketId = activeUsers.get(userId).socketId;
                if (userSockets.has(oldSocketId)) {
                    userSockets.delete(oldSocketId);
                }
            }
            
            // Create new user status
            const userStatus = new UserStatus(userId, socket.id);
            activeUsers.set(userId, userStatus);
            userSockets.set(socket.id, userId);
            
            // Join user to their personal room
            socket.join(userId);
            
            // Notify other users that this user is online
            socket.broadcast.emit('user_online', userId);
            
            // Send current online users to the newly connected user
            const onlineUsers = Array.from(activeUsers.keys()).filter(id => id !== userId);
            socket.emit('online_users', onlineUsers);
            
        } catch (error) {
            console.error('Error in join event:', error);
            socket.emit('error', { message: 'Failed to join chat system' });
        }
    });

    // User leaves the chat system
    socket.on('leave', (userId) => {
        console.log(`User left: ${userId}`);
        handleUserDisconnect(userId, socket.id);
    });

    // Handle message sending
    socket.on('send_message', (data) => {
        console.log('Message received:', data);
        
        try {
            const { chatId, message, recipientId, isGroup } = data;
            const senderId = userSockets.get(socket.id);
            
            if (!senderId) {
                console.error('Sender not found for socket:', socket.id);
                return;
            }

            // Validate message data
            if (!chatId || !message || !message.text) {
                console.error('Invalid message data:', data);
                socket.emit('message_error', { error: 'Invalid message data' });
                return;
            }

            // Enhanced message object
            const enhancedMessage = {
                ...message,
                deliveredTo: [],
                seenBy: [],
                timestamp: message.timestamp || new Date().toISOString()
            };

            // Handle group messages
            if (isGroup) {
                // Emit to all group members except sender
                socket.to(chatId).emit('new_message', {
                    chatId: chatId,
                    message: enhancedMessage,
                    isGroup: true,
                    senderId: senderId
                });
                
                console.log(`Group message sent to chat ${chatId}`);
            } else {
                // Handle individual messages
                if (activeUsers.has(recipientId)) {
                    const recipientSocketId = activeUsers.get(recipientId).socketId;
                    
                    // Send to recipient
                    socket.to(recipientSocketId).emit('new_message', {
                        chatId: chatId,
                        message: enhancedMessage,
                        senderId: senderId
                    });

                    // Mark as delivered
                    enhancedMessage.deliveredTo.push(recipientId);
                    socket.emit('message_delivered', {
                        messageId: message.id,
                        chatId: chatId,
                        deliveredAt: new Date().toISOString()
                    });
                    
                    console.log(`Message sent from ${senderId} to ${recipientId}`);
                } else {
                    // Recipient is offline, store for later delivery
                    console.log(`Recipient ${recipientId} is offline`);
                }
            }

            // Confirm message sent to sender
            socket.emit('message_sent', {
                messageId: message.id,
                chatId: chatId,
                status: 'delivered',
                timestamp: enhancedMessage.timestamp
            });

        } catch (error) {
            console.error('Error handling message:', error);
            socket.emit('message_error', { error: 'Failed to send message' });
        }
    });

    // Handle typing indicators
    socket.on('typing', (data) => {
        try {
            const { chatId, userId, userName, recipientId } = data;
            const senderId = userSockets.get(socket.id);
            
            if (!senderId || senderId !== userId) {
                return;
            }

            // Update typing status
            if (activeUsers.has(userId)) {
                activeUsers.get(userId).isTyping = true;
            }

            // Store typing info
            const typingKey = `${chatId}-${userId}`;
            typingUsers.set(typingKey, {
                userId,
                userName,
                chatId,
                timestamp: Date.now()
            });

            if (recipientId && activeUsers.has(recipientId)) {
                const recipientSocketId = activeUsers.get(recipientId).socketId;
                socket.to(recipientSocketId).emit('user_typing', {
                    chatId: chatId,
                    userId: userId,
                    userName: userName || 'Someone'
                });
            }

            // Auto-clear typing after 5 seconds
            setTimeout(() => {
                if (typingUsers.has(typingKey)) {
                    typingUsers.delete(typingKey);
                    if (recipientId && activeUsers.has(recipientId)) {
                        const recipientSocketId = activeUsers.get(recipientId).socketId;
                        socket.to(recipientSocketId).emit('user_stopped_typing', {
                            chatId: chatId,
                            userId: userId
                        });
                    }
                }
            }, 5000);

        } catch (error) {
            console.error('Error handling typing:', error);
        }
    });

    socket.on('stop_typing', (data) => {
        try {
            const { chatId, userId, recipientId } = data;
            const senderId = userSockets.get(socket.id);
            
            if (!senderId || senderId !== userId) {
                return;
            }

            // Update typing status
            if (activeUsers.has(userId)) {
                activeUsers.get(userId).isTyping = false;
            }

            // Remove from typing users
            const typingKey = `${chatId}-${userId}`;
            typingUsers.delete(typingKey);

            if (recipientId && activeUsers.has(recipientId)) {
                const recipientSocketId = activeUsers.get(recipientId).socketId;
                socket.to(recipientSocketId).emit('user_stopped_typing', {
                    chatId: chatId,
                    userId: userId
                });
            }

        } catch (error) {
            console.error('Error handling stop typing:', error);
        }
    });

    // Handle message delivery confirmation
    socket.on('message_delivered', (data) => {
        try {
            const { messageId, chatId, senderId } = data;
            
            if (activeUsers.has(senderId)) {
                const senderSocketId = activeUsers.get(senderId).socketId;
                io.to(senderSocketId).emit('message_delivered', {
                    messageId: messageId,
                    chatId: chatId,
                    deliveredAt: new Date().toISOString()
                });
            }
        } catch (error) {
            console.error('Error handling message delivered:', error);
        }
    });

    // Handle message seen confirmation
    socket.on('message_seen', (data) => {
        try {
            const { messageId, chatId, senderId } = data;
            
            if (activeUsers.has(senderId)) {
                const senderSocketId = activeUsers.get(senderId).socketId;
                io.to(senderSocketId).emit('message_seen', {
                    messageId: messageId,
                    chatId: chatId,
                    seenAt: new Date().toISOString()
                });
            }
        } catch (error) {
            console.error('Error handling message seen:', error);
        }
    });

    // Handle messages seen in bulk (when user opens chat)
    socket.on('messages_seen', (data) => {
        try {
            const { chatId, userId } = data;
            const viewerId = userSockets.get(socket.id);
            
            if (!viewerId || viewerId !== userId) {
                return;
            }

            // Notify all other participants in the chat
            socket.to(chatId).emit('messages_seen', {
                chatId: chatId,
                seenBy: userId,
                seenAt: new Date().toISOString()
            });

        } catch (error) {
            console.error('Error handling messages seen:', error);
        }
    });

    // Handle user status updates
    socket.on('status_update', (data) => {
        try {
            const { status } = data;
            const userId = userSockets.get(socket.id);
            
            if (!userId || !activeUsers.has(userId)) {
                return;
            }

            const userStatus = activeUsers.get(userId);
            userStatus.setStatus(status);

            // Broadcast status update to all connected users
            socket.broadcast.emit('user_status_changed', {
                userId: userId,
                status: status,
                updatedAt: new Date().toISOString()
            });

        } catch (error) {
            console.error('Error handling status update:', error);
        }
    });

    // Handle joining chat rooms (for group chats)
    socket.on('join_chat', (data) => {
        try {
            const { chatId } = data;
            const userId = userSockets.get(socket.id);
            
            if (!userId) {
                return;
            }

            socket.join(chatId);
            
            if (activeUsers.has(userId)) {
                activeUsers.get(userId).setCurrentChat(chatId);
            }

            console.log(`User ${userId} joined chat ${chatId}`);

        } catch (error) {
            console.error('Error joining chat:', error);
        }
    });

    // Handle leaving chat rooms
    socket.on('leave_chat', (data) => {
        try {
            const { chatId } = data;
            const userId = userSockets.get(socket.id);
            
            if (!userId) {
                return;
            }

            socket.leave(chatId);
            
            if (activeUsers.has(userId)) {
                activeUsers.get(userId).setCurrentChat(null);
            }

            console.log(`User ${userId} left chat ${chatId}`);

        } catch (error) {
            console.error('Error leaving chat:', error);
        }
    });

    // Handle file upload notifications
    socket.on('file_upload', (data) => {
        try {
            const { chatId, fileName, fileSize, fileType, recipientId } = data;
            const senderId = userSockets.get(socket.id);
            
            if (!senderId) {
                return;
            }

            const fileMessage = {
                type: 'file',
                fileName: fileName,
                fileSize: fileSize,
                fileType: fileType,
                senderId: senderId,
                timestamp: new Date().toISOString()
            };

            if (recipientId && activeUsers.has(recipientId)) {
                const recipientSocketId = activeUsers.get(recipientId).socketId;
                socket.to(recipientSocketId).emit('file_received', {
                    chatId: chatId,
                    file: fileMessage
                });
            }

        } catch (error) {
            console.error('Error handling file upload:', error);
        }
    });

    // Handle call requests (voice/video calls)
    socket.on('call_request', (data) => {
        try {
            const { recipientId, callType, chatId } = data;
            const callerId = userSockets.get(socket.id);
            
            if (!callerId || !activeUsers.has(recipientId)) {
                socket.emit('call_failed', { reason: 'Recipient not available' });
                return;
            }

            const recipientSocketId = activeUsers.get(recipientId).socketId;
            
            // Send call request to recipient
            socket.to(recipientSocketId).emit('incoming_call', {
                callerId: callerId,
                callType: callType,
                chatId: chatId,
                timestamp: new Date().toISOString()
            });

            console.log(`Call request from ${callerId} to ${recipientId}`);

        } catch (error) {
            console.error('Error handling call request:', error);
            socket.emit('call_failed', { reason: 'Call setup failed' });
        }
    });

    // Handle call responses
    socket.on('call_response', (data) => {
        try {
            const { callerId, accepted, chatId } = data;
            const recipientId = userSockets.get(socket.id);
            
            if (!recipientId || !activeUsers.has(callerId)) {
                return;
            }

            const callerSocketId = activeUsers.get(callerId).socketId;
            
            socket.to(callerSocketId).emit('call_response', {
                recipientId: recipientId,
                accepted: accepted,
                chatId: chatId,
                timestamp: new Date().toISOString()
            });

        } catch (error) {
            console.error('Error handling call response:', error);
        }
    });

    // Handle call end
    socket.on('end_call', (data) => {
        try {
            const { participantId, chatId } = data;
            const userId = userSockets.get(socket.id);
            
            if (!userId || !activeUsers.has(participantId)) {
                return;
            }

            const participantSocketId = activeUsers.get(participantId).socketId;
            
            socket.to(participantSocketId).emit('call_ended', {
                endedBy: userId,
                chatId: chatId,
                timestamp: new Date().toISOString()
            });

        } catch (error) {
            console.error('Error handling call end:', error);
        }
    });

    // Handle user activity (for away status)
    socket.on('user_activity', () => {
        try {
            const userId = userSockets.get(socket.id);
            
            if (userId && activeUsers.has(userId)) {
                const userStatus = activeUsers.get(userId);
                userStatus.updateLastSeen();
                
                // If user was away, set them back to online
                if (userStatus.status === 'away') {
                    userStatus.setStatus('online');
                    socket.broadcast.emit('user_status_changed', {
                        userId: userId,
                        status: 'online',
                        updatedAt: new Date().toISOString()
                    });
                }
            }

        } catch (error) {
            console.error('Error handling user activity:', error);
        }
    });

    // Handle message reactions
    socket.on('message_reaction', (data) => {
        try {
            const { chatId, messageId, reaction, recipientId } = data;
            const userId = userSockets.get(socket.id);
            
            if (!userId) {
                return;
            }

            const reactionData = {
                messageId: messageId,
                reaction: reaction,
                userId: userId,
                timestamp: new Date().toISOString()
            };

            // Send reaction to recipient(s)
            if (recipientId && activeUsers.has(recipientId)) {
                const recipientSocketId = activeUsers.get(recipientId).socketId;
                socket.to(recipientSocketId).emit('message_reaction', {
                    chatId: chatId,
                    ...reactionData
                });
            } else {
                // Group chat - send to all participants
                socket.to(chatId).emit('message_reaction', {
                    chatId: chatId,
                    ...reactionData
                });
            }

        } catch (error) {
            console.error('Error handling message reaction:', error);
        }
    });

    // Handle disconnect
    socket.on('disconnect', (reason) => {
        console.log(`Client disconnected: ${socket.id}, reason: ${reason}`);
        
        const userId = userSockets.get(socket.id);
        if (userId) {
            handleUserDisconnect(userId, socket.id);
        }
    });

    // Handle connection errors
    socket.on('error', (error) => {
        console.error('Socket error:', error);
        socket.emit('error_response', { 
            message: 'Connection error occurred',
            timestamp: new Date().toISOString()
        });
    });

    // Handle ping/pong for connection health
    socket.on('ping', () => {
        socket.emit('pong', { timestamp: Date.now() });
    });
});

// Helper function to handle user disconnection
function handleUserDisconnect(userId, socketId) {
    try {
        if (activeUsers.has(userId)) {
            const userStatus = activeUsers.get(userId);
            userStatus.isOnline = false;
            userStatus.updateLastSeen();
            
            // Clean up typing indicators
            for (const [key, typingData] of typingUsers.entries()) {
                if (typingData.userId === userId) {
                    typingUsers.delete(key);
                }
            }
            
            activeUsers.delete(userId);
            console.log(`User ${userId} marked as offline`);
        }
        
        if (userSockets.has(socketId)) {
            userSockets.delete(socketId);
        }
        
        // Notify other users that this user went offline
        io.emit('user_offline', {
            userId: userId,
            lastSeen: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Error handling user disconnect:', error);
    }
}

// Periodic cleanup function
setInterval(() => {
    const now = Date.now();
    const INACTIVE_THRESHOLD = 5 * 60 * 1000; // 5 minutes
    
    // Clean up stale typing indicators
    for (const [key, typingData] of typingUsers.entries()) {
        if (now - typingData.timestamp > 10000) { // 10 seconds
            typingUsers.delete(key);
        }
    }
    
    // Mark users as away if they've been inactive
    for (const [userId, userStatus] of activeUsers.entries()) {
        if (userStatus.isOnline && (now - userStatus.lastSeen.getTime()) > INACTIVE_THRESHOLD) {
            if (userStatus.status === 'online') {
                userStatus.setStatus('away');
                io.emit('user_status_changed', {
                    userId: userId,
                    status: 'away',
                    updatedAt: new Date().toISOString()
                });
            }
        }
    }
}, 30000); // Run every 30 seconds

// REST API endpoints
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        activeUsers: activeUsers.size,
        activeConnections: userSockets.size,
        activeChats: chatRooms.size,
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
    });
});

app.get('/api/active-users', (req, res) => {
    const users = Array.from(activeUsers.entries()).map(([userId, status]) => ({
        userId,
        isOnline: status.isOnline,
        status: status.status,
        lastSeen: status.lastSeen,
        isTyping: status.isTyping,
        currentChat: status.currentChat
    }));
    
    res.json({ 
        activeUsers: users,
        totalCount: users.length,
        onlineCount: users.filter(u => u.isOnline).length
    });
});

app.get('/api/stats', (req, res) => {
    const stats = {
        connections: {
            total: userSockets.size,
            active: activeUsers.size
        },
        typing: {
            active: typingUsers.size,
            users: Array.from(typingUsers.values())
        },
        server: {
            uptime: process.uptime(),
            memory: process.memoryUsage(),
            platform: process.platform,
            version: process.version
        },
        timestamp: new Date().toISOString()
    };
    
    res.json(stats);
});

// Error handling middleware
app.use((error, req, res, next) => {
    console.error('Server error:', error);
    res.status(500).json({ 
        error: 'Internal server error',
        timestamp: new Date().toISOString()
    });
});

// Handle 404 errors
app.use((req, res) => {
    res.status(404).json({
        error: 'Not found',
        path: req.path,
        timestamp: new Date().toISOString()
    });
});

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || 'localhost';

server.listen(PORT, HOST, () => {
    console.log(`🚀 Chat server running on http://${HOST}:${PORT}`);
    console.log(`📡 Socket.io server ready for connections`);
    console.log(`📊 Health check available at http://${HOST}:${PORT}/api/health`);
    console.log(`👥 Active users endpoint: http://${HOST}:${PORT}/api/active-users`);
});

// Graceful shutdown handling
const shutdown = (signal) => {
    console.log(`\n${signal} received. Shutting down gracefully...`);
    
    // Notify all connected users about server shutdown
    io.emit('server_shutdown', {
        message: 'Server is shutting down. Please refresh the page.',
        timestamp: new Date().toISOString()
    });
    
    // Close all socket connections
    io.close(() => {
        console.log('Socket.io server closed');
        
        // Close HTTP server
        server.close(() => {
            console.log('HTTP server closed');
            console.log('Process terminated gracefully');
            process.exit(0);
        });
    });
    
    // Force shutdown after 10 seconds
    setTimeout(() => {
        console.error('Forced shutdown due to timeout');
        process.exit(1);
    }, 10000);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
    shutdown('UNCAUGHT_EXCEPTION');
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

module.exports = { app, server, io };