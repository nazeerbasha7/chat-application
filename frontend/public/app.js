// Group chat functionality
async function createGroup() {
    const groupName = document.getElementById('groupName').value.trim();
    
    if (!groupName) {
        showToast('Please enter a group name', 'error');
        return;
    }
    
    if (selectedGroupMembers.length === 0) {
        showToast('Please select at least one member', 'error');
        return;
    }
    
    try {
        const participants = [currentUser.uid, ...selectedGroupMembers.map(m => m.uid)];
        
        const groupData = {
            name: groupName,
            participants: participants,
            isGroup: true,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp(),
            lastMessage: `Group created by ${currentUser.displayName}`,
            lastMessageTime: serverTimestamp(),
            photoURL: generateGroupAvatarURL(groupName)
        };
        
        const groupRef = await addDoc(collection(db, 'chats'), groupData);
        
        // Send system message
        await addDoc(collection(db, 'chats', groupRef.id, 'messages'), {
            text: `${currentUser.displayName} created the group`,
            senderId: 'system',
            senderName: 'System',
            timestamp: serverTimestamp(),
            type: 'system'
        });
        
        closeGroupModal();
        openChat(groupRef.id, null, true);
        showToast('Group created successfully!', 'success');
        
    } catch (error) {
        console.error('Error creating group:', error);
        showToast('Failed to create group', 'error');
    }
}

// Typing indicators
function handleTyping() {
    if (!currentChatId || !socket) return;
    
    if (!isTyping) {
        isTyping = true;
        const recipientIds = currentChat.isGroup 
            ? currentChat.participants.filter(id => id !== currentUser.uid)
            : [currentChat.uid];
            
        recipientIds.forEach(recipientId => {
            socket.emit('typing', {
                chatId: currentChatId,
                userId: currentUser.uid,
                userName: currentUser.displayName,
                recipientId: recipientId
            });
        });
    }
    
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        stopTyping();
    }, 1000);
}

function stopTyping() {
    if (!isTyping) return;
    
    isTyping = false;
    const recipientIds = currentChat.isGroup 
        ? currentChat.participants.filter(id => id !== currentUser.uid)
        : [currentChat.uid];
        
    recipientIds.forEach(recipientId => {
        if (socket && socket.connected) {
            socket.emit('stop_typing', {
                chatId: currentChatId,
                userId: currentUser.uid,
                recipientId: recipientId
            });
        }
    });
}

function handleTypingIndicator(data) {
    if (data.chatId === currentChatId && data.userId !== currentUser.uid) {
        const typingText = document.getElementById('typingText');
        if (typingText) {
            typingText.textContent = currentChat.isGroup 
                ? `${data.userName} is typing...` 
                : 'Typing...';
        }
        document.getElementById('typingIndicator').classList.remove('hidden');
    }
}

function hideTypingIndicator(data) {
    if (data.chatId === currentChatId && data.userId !== currentUser.uid) {
        document.getElementById('typingIndicator').classList.add('hidden');
    }
}

// Update user online status
function updateUserOnlineStatus(userId, isOnline) {
    const userIndex = allUsers.findIndex(user => user.uid === userId);
    if (userIndex !== -1) {
        allUsers[userIndex].isOnline = isOnline;
        
        // Update UI if this is the current chat partner
        if (currentChat && currentChat.uid === userId && !currentChat.isGroup) {
            currentChat.isOnline = isOnline;
            document.getElementById('chatStatus').textContent = isOnline ? 'Online' : 'Offline';
            const chatUserStatus = document.getElementById('chatUserStatus');
            if (chatUserStatus) {
                chatUserStatus.className = `user-status-indicator status-${isOnline ? 'online' : 'offline'}`;
            }
        }
        
        // Reload chat list to update online indicators
        loadUserChats();
    }
}

// Update user status
function updateUserStatus(userId, status) {
    const userIndex = allUsers.findIndex(user => user.uid === userId);
    if (userIndex !== -1) {
        allUsers[userIndex].status = status;
        
        // Update UI if this is the current chat partner
        if (currentChat && currentChat.uid === userId && !currentChat.isGroup) {
            currentChat.status = status;
            const chatUserStatus = document.getElementById('chatUserStatus');
            if (chatUserStatus) {
                chatUserStatus.className = `user-status-indicator status-${status}`;
            }
        }
        
        // Reload chat list to update status indicators
        loadUserChats();
    }
}

// Profile management with image upload
async function saveProfile() {
    const displayName = document.getElementById('profileDisplayName').value.trim();
    const bio = document.getElementById('profileBio').value.trim();
    const status = document.getElementById('userStatus').value;
    
    if (!displayName) {
        showToast('Display name is required', 'error');
        return;
    }
    
    try {
        showButtonLoading('saveProfile', 'profileSaveSpinner', true);
        
        const userDocRef = doc(db, 'users', currentUser.uid);
        await updateDoc(userDocRef, {
            displayName: displayName,
            bio: bio,
            status: status
        });
        
        // Update Firebase Auth profile
        await updateProfile(auth.currentUser, {
            displayName: displayName
        });
        
        currentUser.displayName = displayName;
        currentUser.bio = bio;
        currentUser.status = status;
        
        updateUserUI();
        closeProfile();
        showToast('Profile updated successfully!', 'success');
        
        // Emit status change via socket
        if (socket && socket.connected) {
            socket.emit('status_update', { status: status });
        }
        
    } catch (error) {
        console.error('Error updating profile:', error);
        showToast('Failed to update profile', 'error');
    } finally {
        showButtonLoading('saveProfile', 'profileSaveSpinner', false);
    }
}

// Update user status in Firebase
async function updateUserStatusInFirebase(event) {
    const newStatus = event.target.value;
    
    try {
        const userDocRef = doc(db, 'users', currentUser.uid);
        await updateDoc(userDocRef, {
            status: newStatus
        });
        
        currentUser.status = newStatus;
        
        // Update UI indicator
        const userStatusIndicator = document.getElementById('userStatusIndicator');
        if (userStatusIndicator) {
            userStatusIndicator.className = `user-status-indicator status-${newStatus}`;
        }
        
        // Emit via socket
        if (socket && socket.connected) {
            socket.emit('status_update', { status: newStatus });
        }
        
    } catch (error) {
        console.error('Error updating status:', error);
        showToast('Failed to update status', 'error');
    }
}

// File upload handling
async function handleAvatarUpload(file) {
    if (!file) return null;
    
    try {
        showToast('Uploading image...', 'info');
        const storageRef = ref(storage, `avatars/${currentUser.uid}/${Date.now()}`);
        const uploadResult = await uploadBytes(storageRef, file);
        const downloadURL = await getDownloadURL(uploadResult.ref);
        
        // Update user profile
        await updateDoc(doc(db, 'users', currentUser.uid), {
            photoURL: downloadURL
        });
        
        await updateProfile(auth.currentUser, {
            photoURL: downloadURL
        });
        
        currentUser.photoURL = downloadURL;
        updateUserUI();
        showToast('Profile picture updated!', 'success');
        
        return downloadURL;
    } catch (error) {
        console.error('Error uploading avatar:', error);
        showToast('Failed to upload image', 'error');
        return null;
    }
}

function handleAvatarChange(event) {
    const file = event.target.files[0];
    if (file) {
        // Validate file size (max 5MB)
        if (file.size > 5 * 1024 * 1024) {
            showToast('File size must be less than 5MB', 'error');
            return;
        }
        
        // Validate file type
        if (!file.type.startsWith('image/')) {
            showToast('Please select an image file', 'error');
            return;
        }
        
        handleAvatarUpload(file);
    }
}

function handleFileUpload(event) {
    const files = event.target.files;
    if (files.length > 0) {
        console.log('File selected:', files[0].name);
        showToast('File sharing coming soon!', 'info');
    }
}

// Group Member Search
async function handleMemberSearch(event) {
    const searchTerm = event.target.value.trim().toLowerCase();
    const resultsContainer = document.getElementById('memberSearchResults');
    
    if (!searchTerm) {
        resultsContainer.classList.add('hidden');
        return;
    }
    
    const filteredUsers = allUsers.filter(user => 
        !selectedGroupMembers.some(member => member.uid === user.uid) &&
        (user.displayName.toLowerCase().includes(searchTerm) ||
         user.email.toLowerCase().includes(searchTerm))
    );
    
    if (filteredUsers.length === 0) {
        resultsContainer.innerHTML = '<div class="p-3 text-gray-500 text-center">No users found</div>';
    } else {
        resultsContainer.innerHTML = filteredUsers.map(user => `
            <div class="member-search-item p-3 hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-b-0" data-user-id="${user.uid}">
                <div class="flex items-center space-x-3">
                    <div class="relative">
                        <img src="${user.photoURL}" alt="${user.displayName}" class="w-8 h-8 rounded-full">
                        <div class="user-status-indicator status-${user.status}"></div>
                    </div>
                    <div class="flex-1">
                        <p class="font-medium text-gray-900">${user.displayName}</p>
                        <p class="text-sm text-gray-600">${user.email}</p>
                    </div>
                    <button class="add-member-btn text-blue-500 hover:text-blue-600">
                        <i class="fas fa-plus"></i>
                    </button>
                </div>
            </div>
        `).join('');
        
        resultsContainer.querySelectorAll('.member-search-item').forEach(item => {
            item.addEventListener('click', () => {
                const userId = item.dataset.userId;
                const user = allUsers.find(u => u.uid === userId);
                if (user) {
                    addGroupMember(user);
                }
            });
        });
    }
    
    resultsContainer.classList.remove('hidden');
}

function addGroupMember(user) {
    if (!selectedGroupMembers.some(member => member.uid === user.uid)) {
        selectedGroupMembers.push(user);
        updateSelectedMembersList();
        document.getElementById('memberSearch').value = '';
        document.getElementById('memberSearchResults').classList.add('hidden');
        
        const createBtn = document.getElementById('createGroupBtn');
        createBtn.disabled = selectedGroupMembers.length === 0;
    }
}

function updateSelectedMembersList() {
    const container = document.getElementById('selectedMembers');
    
    if (selectedGroupMembers.length === 0) {
        container.innerHTML = '<p class="text-gray-500 text-sm">No members selected</p>';
        return;
    }
    
    container.innerHTML = selectedGroupMembers.map(member => `
        <div class="flex items-center justify-between p-2 bg-gray-50 rounded-lg">
            <div class="flex items-center space-x-2">
                <img src="${member.photoURL}" alt="${member.displayName}" class="w-6 h-6 rounded-full">
                <span class="text-sm font-medium">${member.displayName}</span>
            </div>
            <button class="remove-member text-red-500 hover:text-red-600" data-user-id="${member.uid}">
                <i class="fas fa-times text-sm"></i>
            </button>
        </div>
    `).join('');
    
    container.querySelectorAll('.remove-member').forEach(btn => {
        btn.addEventListener('click', () => {
            const userId = btn.dataset.userId;
            selectedGroupMembers = selectedGroupMembers.filter(member => member.uid !== userId);
            updateSelectedMembersList();
            
            const createBtn = document.getElementById('createGroupBtn');
            createBtn.disabled = selectedGroupMembers.length === 0;
        });
    });
}

// Pin/Unpin chat functionality
function togglePinChat() {
    if (!currentChatId) return;
    
    const isPinned = pinnedChats.includes(currentChatId);
    
    if (isPinned) {
        pinnedChats = pinnedChats.filter(id => id !== currentChatId);
        showToast('Chat unpinned', 'info');
    } else {
        pinnedChats.push(currentChatId);
        showToast('Chat pinned', 'success');
    }
    
    localStorage.setItem('pinnedChats', JSON.stringify(pinnedChats));
    loadUserChats(); // Refresh chat list
}

// New chat button handler - FIXED
function handleNewChatClick() {
    const searchInput = document.getElementById('searchInput');
    const mobileSearchInput = document.getElementById('mobileSearchInput');
    
    // Focus appropriate search input based on screen size
    if (window.innerWidth < 1024) { // Mobile/tablet
        if (mobileSearchInput) {
            mobileSearchInput.focus();
            mobileSearchInput.placeholder = 'Search users to start chatting...';
        }
    } else { // Desktop
        if (searchInput) {
            searchInput.focus();
            searchInput.placeholder = 'Search users to start chatting...';
        }
    }
    
    // Show search history
    const resultsContainer = window.innerWidth < 1024 
        ? document.getElementById('mobileSearchResults')
        : document.getElementById('searchResults');
        
    if (resultsContainer) {
        showSearchHistory(resultsContainer);
    }
}

// Emoji picker functionality - FIXED
function initializeEmojiPicker() {
    const emojiPicker = document.getElementById('emojiPicker');
    if (!emojiPicker) return;
    
    const emojiGrid = emojiPicker.querySelector('.grid');
    if (emojiGrid) {
        emojiGrid.innerHTML = commonEmojis.map(emoji => 
            `<div class="emoji-item cursor-pointer p-1 hover:bg-gray-100 rounded text-center" data-emoji="${emoji}">${emoji}</div>`
        ).join('');
        
        emojiGrid.addEventListener('click', (e) => {
            if (e.target.classList.contains('emoji-item')) {
                const emoji = e.target.dataset.emoji;
                const messageInput = document.getElementById('messageText');
                if (messageInput) {
                    messageInput.value += emoji;
                    messageInput.focus();
                }
                emojiPicker.classList.add('hidden');
            }
        });
    }
}

function toggleEmojiPicker() {
    const emojiPicker = document.getElementById('emojiPicker');
    if (emojiPicker) {
        emojiPicker.classList.toggle('hidden');
    }
}

// Modal Management
function openProfile() {
    const profileModal = document.getElementById('profileModal');
    const profileMenu = document.getElementById('profileMenu');
    if (profileModal) profileModal.classList.remove('hidden');
    if (profileMenu) profileMenu.classList.add('hidden');
}

function closeProfile() {
    const profileModal = document.getElementById('profileModal');
    if (profileModal) profileModal.classList.add('hidden');
}

function openGroupModal() {
    const groupModal = document.getElementById('groupModal');
    const profileMenu = document.getElementById('profileMenu');
    if (groupModal) groupModal.classList.remove('hidden');
    if (profileMenu) profileMenu.classList.add('hidden');
    selectedGroupMembers = [];
    updateSelectedMembersList();
}

function closeGroupModal() {
    const groupModal = document.getElementById('groupModal');
    if (groupModal) groupModal.classList.add('hidden');
    document.getElementById('groupName').value = '';
    document.getElementById('memberSearch').value = '';
    selectedGroupMembers = [];
    updateSelectedMembersList();
}

function openChatInfo() {
    const chatInfoModal = document.getElementById('chatInfoModal');
    const chatInfoContent = document.getElementById('chatInfoContent');
    
    if (!currentChat || !chatInfoModal || !chatInfoContent) return;
    
    if (currentChat.isGroup) {
        chatInfoContent.innerHTML = `
            <div class="text-center mb-6">
                <img src="${currentChat.photoURL}" alt="${currentChat.name}" class="w-20 h-20 rounded-full mx-auto mb-4">
                <h3 class="text-lg font-semibold">${currentChat.name}</h3>
                <p class="text-gray-600">${currentChat.memberCount} members</p>
            </div>
            <div class="space-y-4">
                <button class="w-full text-left p-3 hover:bg-gray-50 rounded-lg">
                    <i class="fas fa-users mr-3 text-gray-400"></i>
                    View Members
                </button>
                <button class="w-full text-left p-3 hover:bg-gray-50 rounded-lg">
                    <i class="fas fa-bell mr-3 text-gray-400"></i>
                    Notifications
                </button>
                <button class="w-full text-left p-3 hover:bg-gray-50 rounded-lg text-red-600">
                    <i class="fas fa-sign-out-alt mr-3 text-red-400"></i>
                    Leave Group
                </button>
            </div>
        `;
    } else {
        chatInfoContent.innerHTML = `
            <div class="text-center mb-6">
                <div class="relative inline-block">
                    <img src="${currentChat.photoURL}" alt="${currentChat.displayName}" class="w-20 h-20 rounded-full mx-auto mb-4">
                    <div class="user-status-indicator status-${currentChat.status} absolute bottom-3 right-3" style="width: 16px; height: 16px;"></div>
                </div>
                <h3 class="text-lg font-semibold">${currentChat.displayName}</h3>
                <p class="text-gray-600">${currentChat.email}</p>
                ${currentChat.bio ? `<p class="text-sm text-gray-500 mt-2">${currentChat.bio}</p>` : ''}
                <p class="text-sm text-gray-500 mt-2 capitalize">
                    ${currentChat.status} ${!currentChat.isOnline ? `• ${getLastSeenText(currentChat.lastSeen)}` : ''}
                </p>
            </div>
            <div class="space-y-4">
                <button class="w-full text-left p-3 hover:bg-gray-50 rounded-lg">
                    <i class="fas fa-bell mr-3 text-gray-400"></i>
                    Notifications
                </button>
                <button class="w-full text-left p-3 hover:bg-gray-50 rounded-lg text-red-600">
                    <i class="fas fa-ban mr-3 text-red-400"></i>
                    Block User
                </button>
            </div>
        `;
    }
    
    chatInfoModal.classList.remove('hidden');
}

function closeChatInfo() {
    const chatInfoModal = document.getElementById('chatInfoModal');
    if (chatInfoModal) chatInfoModal.classList.add('hidden');
}

// Mobile UI Functions
function toggleMobileMenu() {
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    
    if (sidebar) sidebar.classList.toggle('active');
    if (overlay) overlay.classList.toggle('hidden');
}

function closeMobileMenu() {
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    
    if (sidebar) sidebar.classList.remove('active');
    if (overlay) overlay.classList.add('hidden');
}

function backToChatList() {
    document.getElementById('chatInterface').classList.add('hidden');
    document.getElementById('welcomeScreen').classList.remove('hidden');
    currentChat = null;
    currentChatId = null;
    
    // Leave current chat room
    if (socket && socket.connected && currentChatId) {
        socket.emit('leave_chat', { chatId: currentChatId });
    }
}

function toggleProfileMenu() {
    const profileMenu = document.getElementById('profileMenu');
    if (profileMenu) profileMenu.classList.toggle('hidden');
}

// Message status functions
function getMessageStatusIcon(status) {
    switch (status) {
        case 'sent': return '<i class="fas fa-check text-gray-400"></i>';
        case 'delivered': return '<i class="fas fa-check-double text-gray-400"></i>';
        case 'seen': return '<i class="fas fa-check-double text-blue-500"></i>';
        default: return '';
    }
}

function updateMessageStatus(messageId, status) {
    if (!currentChatId) return;
    
    const messageRef = doc(db, 'chats', currentChatId, 'messages', messageId);
    updateDoc(messageRef, { status }).catch(console.error);
}

function markMessagesAsSeen(chatId) {
    if (!socket || !socket.connected || !currentUser) return;
    
    socket.emit('messages_seen', {
        chatId: chatId,
        userId: currentUser.uid
    });
}

// Notification Functions
function requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
}

function showNotification(title, body, icon = null) {
    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { 
            body, 
            icon: icon || '/favicon.ico',
            badge: '/favicon.ico',
            tag: 'chat-notification'
        });
    }
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = `toast p-4 rounded-lg shadow-lg text-white mb-2 transform transition-transform duration-300 translate-x-full`;
    
    switch (type) {
        case 'success':
            toast.classList.add('bg-green-500');
            break;
        case 'error':
            toast.classList.add('bg-red-500');
            break;
        case 'warning':
            toast.classList.add('bg-yellow-500');
            break;
        default:
            toast.classList.add('bg-blue-500');
    }
    
    toast.innerHTML = `
        <div class="flex items-center justify-between">
            <span>${message}</span>
            <button class="ml-4 text-white hover:text-gray-200" onclick="this.parentElement.parentElement.remove()">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `;
    
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.classList.remove('translate-x-full');
    }, 100);
    
    setTimeout(() => {
        toast.classList.add('translate-x-full');
        setTimeout(() => {
            if (toast.parentElement) {
                toast.remove();
            }
        }, 300);
    }, 5000);
}

// Error Handling
function handleAuthError(error, errorElementId) {
    let errorMessage = 'An error occurred. Please try again.';
    
    switch (error.code) {
        case 'auth/user-not-found':
        case 'auth/wrong-password':
            errorMessage = 'Invalid email or password.';
            break;
        case 'auth/email-already-in-use':
            errorMessage = 'This email is already registered. Please sign in instead.';
            break;
        case 'auth/weak-password':
            errorMessage = 'Password is too weak. Please choose a stronger password.';
            break;
        case 'auth/invalid-email':
            errorMessage = 'Please enter a valid email address.';
            break;
        case 'auth/network-request-failed':
            errorMessage = 'Network error. Please check your connection and try again.';
            break;
        case 'auth/popup-closed-by-user':
            errorMessage = 'Sign-in was cancelled. Please try again.';
            break;
        case 'auth/popup-blocked':
            errorMessage = 'Pop-up was blocked. Please allow pop-ups and try again.';
            break;
        default:
            console.error('Unhandled auth error:', error);
    }
    
    showError(errorMessage, errorElementId);
}

function showError(message, errorElementId = 'loginError', type = 'error') {
    const errorElement = document.getElementById(errorElementId);
    if (!errorElement) return;
    
    const errorText = errorElement.querySelector('p');
    if (errorText) {
        errorText.textContent = message;
        errorElement.classList.remove('hidden');
        
        if (type === 'success') {
            errorElement.className = 'mb-4 p-3 bg-green-50 border border-green-200 rounded-lg';
            errorText.className = 'text-green-600 text-sm text-center';
        } else {
            errorElement.className = 'mb-4 p-3 bg-red-50 border border-red-200 rounded-lg error-message';
            errorText.className = 'text-red-600 text-sm text-center';
        }
        
        setTimeout(() => {
            clearError(errorElementId);
        }, 5000);
    }
}

function clearError(errorElementId) {
    const errorElement = document.getElementById(errorElementId);
    if (errorElement) {
        errorElement.classList.add('hidden');
        errorElement.classList.remove('error-message');
    }
}

function clearAllErrors() {
    clearError('loginError');
    clearError('signupError');
}

function clearAllForms() {
    const loginEmail = document.getElementById('loginEmail');
    const loginPassword = document.getElementById('loginPassword');
    if (loginEmail) loginEmail.value = '';
    if (loginPassword) loginPassword.value = '';
    
    const signupDisplayName = document.getElementById('signupDisplayName');
    const signupEmail = document.getElementById('signupEmail');
    const signupPassword = document.getElementById('signupPassword');
    const confirmPassword = document.getElementById('confirmPassword');
    if (signupDisplayName) signupDisplayName.value = '';
    if (signupEmail) signupEmail.value = '';
    if (signupPassword) signupPassword.value = '';
    if (confirmPassword) confirmPassword.value = '';
}

function setButtonLoading(button, spinner, isLoading) {
    if (!button) return;
    
    if (isLoading) {
        button.disabled = true;
        if (spinner) spinner.classList.remove('hidden');
    } else {
        button.disabled = false;
        if (spinner) spinner.classList.add('hidden');
    }
}

function showButtonLoading(buttonId, spinnerId, isLoading) {
    const button = document.getElementById(buttonId);
    const spinner = document.getElementById(spinnerId);
    setButtonLoading(button, spinner, isLoading);
}

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// Utility functions
function formatTimestamp(timestamp) {
    if (!timestamp) return '';
    
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    const now = new Date();
    const diff = now - date;
    
    if (diff < 60000) return 'Now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
    if (diff < 604800000) return Math.floor(diff / 86400000) + 'd ago';
    
    return date.toLocaleDateString();
}

function getLastSeenText(lastSeen) {
    if (!lastSeen) return 'Last seen long ago';
    
    const date = lastSeen.toDate ? lastSeen.toDate() : new Date(lastSeen);
    const now = new Date();
    const diff = now - date;
    
    if (diff < 300000) return 'Last seen just now'; // 5 minutes
    if (diff < 3600000) return `Last seen ${Math.floor(diff / 60000)} minutes ago`;
    if (diff < 86400000) return `Last seen ${Math.floor(diff / 3600000)} hours ago`;
    
    return `Last seen ${date.toLocaleDateString()}`;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function generateAvatarURL(name) {
    const encodedName = encodeURIComponent(name || 'User');
    return `https://ui-avatars.com/api/?name=${encodedName}&background=4F8AF0&color=fff&size=128`;
}

function generateGroupAvatarURL(name) {
    const encodedName = encodeURIComponent(name || 'Group');
    return `https://ui-avatars.com/api/?name=${encodedName}&background=10B981&color=fff&size=128`;
}

console.log('Enhanced Chat App initialized successfully');import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, updateProfile } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { getFirestore, doc, setDoc, getDoc, updateDoc, collection, query, orderBy, limit, onSnapshot, addDoc, serverTimestamp, where, getDocs, or, deleteDoc, arrayUnion, arrayRemove } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-storage.js';

// Your Firebase configuration
const firebaseConfig = {
    apiKey: "AIzaSyB0KbGaN5_Sly2eeEFAf9OZkIkZHEfRjKo",
    authDomain: "my-diary-project-1da94.firebaseapp.com",
    projectId: "my-diary-project-1da94",
    storageBucket: "my-diary-project-1da94.firebasestorage.app",
    messagingSenderId: "811041466411",
    appId: "1:811041466411:web:8a15d8fa62921223ef226e"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const googleProvider = new GoogleAuthProvider();

// Socket.io connection
let socket = null;

// Application State
let currentUser = null;
let currentChat = null;
let currentChatId = null;
let isTyping = false;
let typingTimeout = null;
let messageListeners = [];
let userListeners = [];
let allUsers = [];
let searchHistory = JSON.parse(localStorage.getItem('chatSearchHistory') || '[]');
let selectedGroupMembers = [];
let pinnedChats = JSON.parse(localStorage.getItem('pinnedChats') || '[]');

// Emoji data
const commonEmojis = [
    '😀', '😂', '🤣', '😊', '😍', '🥰', '😘', '😋', '😎', '🤔', 
    '😏', '😴', '😭', '😢', '😡', '🤬', '😱', '😨', '🤯', '🥴', 
    '😵', '🤐', '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '😇', '🤠', 
    '🤡', '🥳', '😈', '👻', '💀', '👽', '🤖', '💩', '😺', '😸',
    '❤️', '💙', '💚', '💛', '🧡', '💜', '🤍', '🖤', '🤎', '💔', 
    '❣️', '💕', '💖', '💗', '💘', '💝', '💞', '💟', '👍', '👎', 
    '👌', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', 
    '☝️', '✋', '🤚', '🖐️', '🖖', '👋', '🤏', '💪', '🦾', '🙏', 
    '🔥', '⭐', '🎉', '🎊', '💯', '✅', '❌'
];

// DOM Elements
const loginPage = document.getElementById('loginPage');
const signupPage = document.getElementById('signupPage');
const chatApp = document.getElementById('chatApp');
const loadingScreen = document.getElementById('loadingScreen');

// Initialize App
document.addEventListener('DOMContentLoaded', function() {
    initializeFirebaseAuth();
    setupEventListeners();
    connectSocket();
    initializeEmojiPicker();
    loadSearchHistory();
    requestNotificationPermission();
});

// Socket.io Connection
function connectSocket() {
    socket = io('http://localhost:3000', {
        transports: ['websocket'],
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000
    });
    
    socket.on('connect', () => {
        console.log('Connected to socket server');
        if (currentUser) {
            socket.emit('join', currentUser.uid);
        }
    });
    
    socket.on('disconnect', () => {
        console.log('Disconnected from socket server');
    });
    
    socket.on('new_message', (messageData) => {
        handleIncomingMessage(messageData);
        if (messageData.senderId !== currentUser.uid) {
            showNotification('New message', messageData.message.text);
        }
    });
    
    socket.on('user_typing', (data) => {
        handleTypingIndicator(data);
    });
    
    socket.on('user_stopped_typing', (data) => {
        hideTypingIndicator(data);
    });
    
    socket.on('user_online', (userId) => {
        updateUserOnlineStatus(userId, true);
    });
    
    socket.on('user_offline', (data) => {
        updateUserOnlineStatus(data.userId, false);
    });

    socket.on('message_delivered', (data) => {
        updateMessageStatus(data.messageId, 'delivered');
    });

    socket.on('message_seen', (data) => {
        updateMessageStatus(data.messageId, 'seen');
    });

    socket.on('user_status_changed', (data) => {
        updateUserStatus(data.userId, data.status);
    });
}

// Event Listeners Setup
function setupEventListeners() {
    // Auth page navigation
    document.getElementById('goToSignup')?.addEventListener('click', showSignupPage);
    document.getElementById('goToLogin')?.addEventListener('click', showLoginPage);
    
    // Google OAuth
    document.getElementById('googleSignInBtn')?.addEventListener('click', handleGoogleSignIn);
    document.getElementById('googleSignUpBtn')?.addEventListener('click', handleGoogleSignIn);
    
    // Email/Password forms
    document.getElementById('loginForm')?.addEventListener('submit', handleEmailSignIn);
    document.getElementById('signupForm')?.addEventListener('submit', handleEmailSignUp);
    
    // Logout - FIXED
    document.getElementById('logout')?.addEventListener('click', handleLogout);
    
    // Profile management
    document.getElementById('profileDropdown')?.addEventListener('click', toggleProfileMenu);
    document.getElementById('myAccount')?.addEventListener('click', openProfile);
    document.getElementById('closeProfile')?.addEventListener('click', closeProfile);
    document.getElementById('cancelProfile')?.addEventListener('click', closeProfile);
    document.getElementById('saveProfile')?.addEventListener('click', saveProfile);
    document.getElementById('changeAvatar')?.addEventListener('click', () => document.getElementById('avatarInput').click());
    document.getElementById('avatarInput')?.addEventListener('change', handleAvatarChange);
    
    // Group creation
    document.getElementById('createGroup')?.addEventListener('click', openGroupModal);
    document.getElementById('closeGroup')?.addEventListener('click', closeGroupModal);
    document.getElementById('cancelGroup')?.addEventListener('click', closeGroupModal);
    document.getElementById('createGroupBtn')?.addEventListener('click', createGroup);
    document.getElementById('memberSearch')?.addEventListener('input', debounce(handleMemberSearch, 300));
    
    // Chat info
    document.getElementById('chatInfoBtn')?.addEventListener('click', openChatInfo);
    document.getElementById('closeChatInfo')?.addEventListener('click', closeChatInfo);
    document.getElementById('pinChatBtn')?.addEventListener('click', togglePinChat);
    
    // Mobile menu
    document.getElementById('mobileMenuToggle')?.addEventListener('click', toggleMobileMenu);
    document.getElementById('sidebarOverlay')?.addEventListener('click', closeMobileMenu);
    document.getElementById('backToChatList')?.addEventListener('click', backToChatList);
    
    // Chat functionality
    document.getElementById('sendMessage')?.addEventListener('click', sendMessage);
    document.getElementById('messageText')?.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });
    
    // Add typing indicator for message input
    document.getElementById('messageText')?.addEventListener('input', handleTyping);
    
    // Emoji picker - FIXED
    document.getElementById('emojiBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleEmojiPicker();
    });
    
    // Search - FIXED
    document.getElementById('searchInput')?.addEventListener('input', debounce(handleSearch, 300));
    document.getElementById('searchInput')?.addEventListener('focus', () => showSearchHistory(document.getElementById('searchResults')));
    document.getElementById('mobileSearchInput')?.addEventListener('input', debounce(handleSearch, 300));
    document.getElementById('mobileSearchInput')?.addEventListener('focus', () => showSearchHistory(document.getElementById('mobileSearchResults')));
    
    // File upload
    document.getElementById('fileUpload')?.addEventListener('click', () => {
        document.getElementById('fileInput').click();
    });
    document.getElementById('fileInput')?.addEventListener('change', handleFileUpload);
    
    // New chat - FIXED for mobile
    document.getElementById('newChatBtn')?.addEventListener('click', handleNewChatClick);
    document.getElementById('startNewChat')?.addEventListener('click', handleNewChatClick);
    
    // Call buttons
    document.getElementById('voiceCallBtn')?.addEventListener('click', () => showToast('Voice calls coming soon!', 'info'));
    document.getElementById('videoCallBtn')?.addEventListener('click', () => showToast('Video calls coming soon!', 'info'));
    
    // Status update
    document.getElementById('userStatus')?.addEventListener('change', updateUserStatusInFirebase);
    
    // Close dropdowns when clicking outside
    document.addEventListener('click', (e) => {
        const profileDropdown = document.getElementById('profileDropdown');
        const profileMenu = document.getElementById('profileMenu');
        if (profileDropdown && !profileDropdown.contains(e.target)) {
            profileMenu?.classList.add('hidden');
        }
        
        const searchResults = document.getElementById('searchResults');
        const searchInput = document.getElementById('searchInput');
        if (searchInput && !searchInput.contains(e.target) && searchResults && !searchResults.contains(e.target)) {
            searchResults.classList.add('hidden');
        }
        
        const mobileSearchResults = document.getElementById('mobileSearchResults');
        const mobileSearchInput = document.getElementById('mobileSearchInput');
        if (mobileSearchInput && !mobileSearchInput.contains(e.target) && mobileSearchResults && !mobileSearchResults.contains(e.target)) {
            mobileSearchResults.classList.add('hidden');
        }
        
        const emojiPicker = document.getElementById('emojiPicker');
        const emojiBtn = document.getElementById('emojiBtn');
        if (emojiBtn && !emojiBtn.contains(e.target) && emojiPicker && !emojiPicker.contains(e.target)) {
            emojiPicker.classList.add('hidden');
        }
    });
}

function initializeFirebaseAuth() {
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('User signed in:', user.email);
            await handleUserSignedIn(user);
        } else {
            console.log('User signed out');
            handleUserSignedOut();
        }
    });
}

async function handleUserSignedIn(firebaseUser) {
    showLoadingScreen();
    
    try {
        const userDocRef = doc(db, 'users', firebaseUser.uid);
        const userDoc = await getDoc(userDocRef);
        
        let userData;
        if (userDoc.exists()) {
            userData = userDoc.data();
        } else {
            userData = {
                uid: firebaseUser.uid,
                email: firebaseUser.email,
                displayName: firebaseUser.displayName || 'User',
                photoURL: firebaseUser.photoURL || generateAvatarURL(firebaseUser.displayName || firebaseUser.email),
                bio: '',
                status: 'online',
                isOnline: true,
                createdAt: serverTimestamp(),
                lastSeen: serverTimestamp()
            };
            
            await setDoc(userDocRef, userData);
        }
        
        // Update online status
        await updateDoc(userDocRef, {
            isOnline: true,
            lastSeen: serverTimestamp()
        });
        
        currentUser = {
            uid: firebaseUser.uid,
            email: userData.email,
            displayName: userData.displayName,
            photoURL: userData.photoURL,
            bio: userData.bio || '',
            status: userData.status || 'online'
        };
        
        // Join socket room
        if (socket && socket.connected) {
            socket.emit('join', currentUser.uid);
        }
        
        // Update UI and show chat app
        updateUserUI();
        await loadUsers();
        await loadUserChats();
        showChatApp();
        
    } catch (error) {
        console.error('Error handling user sign in:', error);
        showToast('Failed to load user data. Please try again.', 'error');
        hideLoadingScreen();
    }
}

async function handleUserSignedOut() {
    if (currentUser) {
        const userDocRef = doc(db, 'users', currentUser.uid);
        try {
            await updateDoc(userDocRef, {
                isOnline: false,
                lastSeen: serverTimestamp()
            });
        } catch (error) {
            console.error('Error updating offline status:', error);
        }
        
        if (socket && socket.connected) {
            socket.emit('leave', currentUser.uid);
        }
    }
    
    // Clear listeners
    messageListeners.forEach(unsubscribe => unsubscribe());
    userListeners.forEach(unsubscribe => unsubscribe());
    messageListeners = [];
    userListeners = [];
    
    currentUser = null;
    currentChat = null;
    currentChatId = null;
    allUsers = [];
    
    showLoginPage();
}

// Authentication Functions
async function handleGoogleSignIn(event) {
    const button = event.target.closest('button');
    const spinner = button.querySelector('.loading-spinner');
    
    try {
        setButtonLoading(button, spinner, true);
        clearError(button.closest('#loginPage') ? 'loginError' : 'signupError');
        
        const result = await signInWithPopup(auth, googleProvider);
        console.log('Google sign-in successful:', result.user.email);
        
    } catch (error) {
        console.error('Google sign-in error:', error);
        handleAuthError(error, button.closest('#loginPage') ? 'loginError' : 'signupError');
    } finally {
        setButtonLoading(button, spinner, false);
    }
}

async function handleEmailSignIn(event) {
    event.preventDefault();
    
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const submitBtn = document.getElementById('loginSubmitBtn');
    const spinner = document.getElementById('loginSpinner');
    
    if (!email || !password) {
        showError('Please fill in all fields.', 'loginError');
        return;
    }
    
    try {
        setButtonLoading(submitBtn, spinner, true);
        clearError('loginError');
        
        await signInWithEmailAndPassword(auth, email, password);
        console.log('Email sign-in successful');
        
    } catch (error) {
        console.error('Email sign-in error:', error);
        handleAuthError(error, 'loginError');
    } finally {
        setButtonLoading(submitBtn, spinner, false);
    }
}

async function handleEmailSignUp(event) {
    event.preventDefault();
    
    const displayName = document.getElementById('signupDisplayName').value.trim();
    const email = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;
    const submitBtn = document.getElementById('signupSubmitBtn');
    const spinner = document.getElementById('signupSpinner');
    
    if (!displayName || !email || !password || !confirmPassword) {
        showError('Please fill in all fields.', 'signupError');
        return;
    }
    
    if (password !== confirmPassword) {
        showError('Passwords do not match.', 'signupError');
        return;
    }
    
    if (password.length < 6) {
        showError('Password must be at least 6 characters long.', 'signupError');
        return;
    }
    
    try {
        setButtonLoading(submitBtn, spinner, true);
        clearError('signupError');
        
        const result = await createUserWithEmailAndPassword(auth, email, password);
        
        await updateProfile(result.user, {
            displayName: displayName,
            photoURL: generateAvatarURL(displayName)
        });
        
        console.log('Email sign-up successful');
        
    } catch (error) {
        console.error('Email sign-up error:', error);
        handleAuthError(error, 'signupError');
    } finally {
        setButtonLoading(submitBtn, spinner, false);
    }
}

async function handleLogout() {
    try {
        // Update offline status first
        if (currentUser) {
            const userDocRef = doc(db, 'users', currentUser.uid);
            await updateDoc(userDocRef, {
                isOnline: false,
                lastSeen: serverTimestamp()
            });
        }
        
        await signOut(auth);
        console.log('User signed out successfully');
        
        // Clear local state
        currentUser = null;
        currentChat = null;
        currentChatId = null;
        
        // Disconnect socket
        if (socket) {
            socket.disconnect();
        }
        
        showToast('Logged out successfully', 'success');
        
    } catch (error) {
        console.error('Logout error:', error);
        showToast('Failed to sign out. Please try again.', 'error');
    }
}

// UI Management Functions
function showLoginPage() {
    hideAllPages();
    loginPage.classList.remove('hidden');
    clearAllErrors();
    clearAllForms();
}

function showSignupPage() {
    hideAllPages();
    signupPage.classList.remove('hidden');
    clearAllErrors();
    clearAllForms();
}

function showLoadingScreen() {
    hideAllPages();
    loadingScreen.classList.remove('hidden');
}

function hideLoadingScreen() {
    loadingScreen.classList.add('hidden');
}

function showChatApp() {
    hideAllPages();
    chatApp.classList.remove('hidden');
}

function hideAllPages() {
    loginPage.classList.add('hidden');
    signupPage.classList.add('hidden');
    loadingScreen.classList.add('hidden');
    chatApp.classList.add('hidden');
}

function updateUserUI() {
    if (!currentUser) return;
    
    const userName = document.getElementById('userName');
    const userAvatar = document.getElementById('userAvatar');
    const userStatusIndicator = document.getElementById('userStatusIndicator');
    
    if (userName) userName.textContent = currentUser.displayName;
    if (userAvatar) userAvatar.src = currentUser.photoURL;
    if (userStatusIndicator) {
        userStatusIndicator.className = `user-status-indicator status-${currentUser.status}`;
    }
    
    const profileAvatar = document.getElementById('profileAvatar');
    const profileDisplayName = document.getElementById('profileDisplayName');
    const profileEmail = document.getElementById('profileEmail');
    const profileBio = document.getElementById('profileBio');
    const userStatus = document.getElementById('userStatus');
    
    if (profileAvatar) profileAvatar.src = currentUser.photoURL;
    if (profileDisplayName) profileDisplayName.value = currentUser.displayName;
    if (profileEmail) profileEmail.value = currentUser.email;
    if (profileBio) profileBio.value = currentUser.bio || '';
    if (userStatus) userStatus.value = currentUser.status || 'online';
}

// Load all users for chat discovery
async function loadUsers() {
    const usersQuery = query(collection(db, 'users'));
    
    const unsubscribe = onSnapshot(usersQuery, (snapshot) => {
        allUsers = [];
        snapshot.forEach(doc => {
            const userData = doc.data();
            if (userData.uid !== currentUser.uid) {
                allUsers.push({
                    uid: userData.uid,
                    displayName: userData.displayName,
                    email: userData.email,
                    photoURL: userData.photoURL,
                    bio: userData.bio || '',
                    isOnline: userData.isOnline || false,
                    lastSeen: userData.lastSeen,
                    status: userData.status || 'offline'
                });
            }
        });
        console.log('Loaded users:', allUsers.length);
    });
    
    userListeners.push(unsubscribe);
}

// Load user's chats (both individual and group) - FIXED
async function loadUserChats() {
    if (!currentUser) return;
    
    const chatsQuery = query(
        collection(db, 'chats'),
        where('participants', 'array-contains', currentUser.uid),
        orderBy('lastMessageTime', 'desc')
    );
    
    const unsubscribe = onSnapshot(chatsQuery, async (snapshot) => {
        const chatList = document.getElementById('chatList');
        if (!chatList) return;
        
        const chats = [];
        
        for (const docSnapshot of snapshot.docs) {
            const chatData = docSnapshot.data();
            const chatId = docSnapshot.id;
            
            if (chatData.isGroup) {
                // Handle group chat
                chats.push({
                    id: chatId,
                    name: chatData.name,
                    avatar: chatData.photoURL || generateGroupAvatarURL(chatData.name),
                    lastMessage: chatData.lastMessage || 'No messages yet',
                    timestamp: formatTimestamp(chatData.lastMessageTime),
                    unread: 0,
                    online: false,
                    isGroup: true,
                    memberCount: chatData.participants.length,
                    isPinned: pinnedChats.includes(chatId)
                });
            } else {
                // Handle individual chat
                const otherParticipantId = chatData.participants.find(id => id !== currentUser.uid);
                const otherUser = allUsers.find(user => user.uid === otherParticipantId);
                
                if (otherUser) {
                    chats.push({
                        id: chatId,
                        name: otherUser.displayName,
                        avatar: otherUser.photoURL,
                        lastMessage: chatData.lastMessage || 'No messages yet',
                        timestamp: formatTimestamp(chatData.lastMessageTime),
                        unread: 0,
                        online: otherUser.isOnline,
                        userId: otherUser.uid,
                        isGroup: false,
                        status: otherUser.status || 'offline',
                        isPinned: pinnedChats.includes(chatId)
                    });
                }
            }
        }
        
        // Sort chats: pinned first, then by timestamp
        chats.sort((a, b) => {
            if (a.isPinned && !b.isPinned) return -1;
            if (!a.isPinned && b.isPinned) return 1;
            return new Date(b.lastMessageTime) - new Date(a.lastMessageTime);
        });
        
        renderChatList(chats);
    });
    
    messageListeners.push(unsubscribe);
}

function renderChatList(chats) {
    const chatList = document.getElementById('chatList');
    if (!chatList) return;
    
    if (chats.length === 0) {
        chatList.innerHTML = `
            <div class="text-center py-8 text-gray-500">
                <i class="fas fa-comments text-3xl mb-2 opacity-50"></i>
                <p>No chats yet</p>
                <p class="text-sm">Start a new conversation!</p>
            </div>
        `;
        return;
    }
    
    chatList.innerHTML = chats.map(chat => `
        <div class="chat-item p-3 rounded-lg hover:bg-gray-50 cursor-pointer border border-transparent hover:border-gray-200 transition-all ${chat.isPinned ? 'pinned' : ''}" 
             data-chat-id="${chat.id}" data-user-id="${chat.userId || ''}" data-is-group="${chat.isGroup}">
            <div class="flex items-center space-x-3">
                <div class="relative">
                    ${chat.isGroup ? 
                        `<div class="group-avatar">
                            <img src="${chat.avatar}" alt="${chat.name}" class="w-10 h-10 rounded-full">
                            <span class="member-count">${chat.memberCount}</span>
                        </div>` :
                        `<img src="${chat.avatar}" alt="${chat.name}" class="w-10 h-10 rounded-full">
                        <div class="user-status-indicator status-${chat.status}"></div>`
                    }
                </div>
                <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between">
                        <p class="font-medium text-gray-900 truncate flex items-center">
                            ${chat.isPinned ? '<i class="fas fa-thumbtack text-yellow-500 mr-1 text-xs"></i>' : ''}
                            ${chat.name}
                        </p>
                        <span class="text-xs text-gray-500">${chat.timestamp}</span>
                    </div>
                    <p class="text-sm text-gray-600 truncate">${chat.lastMessage}</p>
                    ${chat.isGroup ? '<span class="text-xs text-blue-600"><i class="fas fa-users mr-1"></i>Group</span>' : 
                      `<span class="text-xs text-gray-500">${chat.online ? 'Online' : 'Offline'}</span>`}
                </div>
                <div class="flex flex-col items-end space-y-1">
                    ${chat.unread > 0 ? `<span class="bg-blue-500 text-white text-xs rounded-full px-2 py-1 min-w-[20px] text-center">${chat.unread}</span>` : ''}
                </div>
            </div>
        </div>
    `).join('');
    
    // Add click listeners to chat items
    chatList.querySelectorAll('.chat-item').forEach(item => {
        item.addEventListener('click', () => {
            const chatId = item.dataset.chatId;
            const userId = item.dataset.userId;
            const isGroup = item.dataset.isGroup === 'true';
            openChat(chatId, userId, isGroup);
        });
    });
}

// Open a chat (individual or group)
async function openChat(chatId, userId, isGroup = false) {
    currentChatId = chatId;
    
    if (isGroup) {
        const chatDoc = await getDoc(doc(db, 'chats', chatId));
        if (chatDoc.exists()) {
            const chatData = chatDoc.data();
            currentChat = {
                isGroup: true,
                name: chatData.name,
                photoURL: chatData.photoURL || generateGroupAvatarURL(chatData.name),
                participants: chatData.participants,
                memberCount: chatData.participants.length
            };
        }
    } else {
        currentChat = allUsers.find(user => user.uid === userId);
        if (currentChat) {
            currentChat.isGroup = false;
        }
    }
    
    if (!currentChat) {
        console.error('Chat not found');
        return;
    }
    
    // Update UI to show chat interface
    document.getElementById('welcomeScreen').classList.add('hidden');
    document.getElementById('chatInterface').classList.remove('hidden');
    
    // Update chat header
    document.getElementById('chatAvatar').src = currentChat.photoURL || currentChat.avatar;
    document.getElementById('chatTitle').textContent = currentChat.displayName || currentChat.name;
    
    const chatUserStatus = document.getElementById('chatUserStatus');
    if (isGroup) {
        document.getElementById('chatStatus').textContent = `${currentChat.memberCount} members`;
        if (chatUserStatus) chatUserStatus.className = 'user-status-indicator status-online';
        document.getElementById('memberCount').textContent = currentChat.memberCount;
        document.getElementById('memberCount').classList.remove('hidden');
    } else {
        document.getElementById('chatStatus').textContent = currentChat.isOnline ? 'Online' : getLastSeenText(currentChat.lastSeen);
        if (chatUserStatus) chatUserStatus.className = `user-status-indicator status-${currentChat.status || 'offline'}`;
        document.getElementById('memberCount').classList.add('hidden');
    }
    
    // Load messages for this chat
    loadChatMessages(chatId);
    
    // Close mobile menu if open
    closeMobileMenu();
    
    // Mark messages as seen
    markMessagesAsSeen(chatId);
    
    // Join chat room for socket events
    if (socket && socket.connected) {
        socket.emit('join_chat', { chatId });
    }
}

// Load messages for a specific chat
function loadChatMessages(chatId) {
    // Clear existing message listener
    if (messageListeners.length > 1) {
        messageListeners[messageListeners.length - 1]();
        messageListeners.pop();
    }
    
    const messagesQuery = query(
        collection(db, 'chats', chatId, 'messages'),
        orderBy('timestamp', 'asc'),
        limit(50)
    );
    
    const unsubscribe = onSnapshot(messagesQuery, (snapshot) => {
        const messages = [];
        snapshot.forEach(doc => {
            messages.push({
                id: doc.id,
                ...doc.data()
            });
        });
        
        renderMessages(messages);
    });
    
    messageListeners.push(unsubscribe);
}

function renderMessages(messages) {
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    
    container.innerHTML = messages.map(message => {
        const isOwn = message.senderId === currentUser.uid;
        const timestamp = formatTimestamp(message.timestamp);
        
        return `
            <div class="flex ${isOwn ? 'justify-end' : 'justify-start'}">
                <div class="message-bubble ${isOwn ? 'message-sent' : 'message-received'} px-4 py-2 rounded-2xl relative group max-w-xs md:max-w-md">
                    <p class="text-sm">${escapeHtml(message.text)}</p>
                    <div class="flex items-center justify-between mt-1">
                        <span class="text-xs opacity-75">${timestamp}</span>
                        ${isOwn ? `<div class="message-status text-xs opacity-75 ml-2">${getMessageStatusIcon(message.status || 'sent')}</div>` : ''}
                    </div>
                    
                    <!-- Message Actions -->
                    <div class="message-actions opacity-0 group-hover:opacity-100 transition-opacity">
                        <div class="flex items-center space-x-1 bg-white rounded-full shadow-lg p-1">
                            <button class="emoji-react p-1 hover:bg-gray-100 rounded-full" data-message-id="${message.id}" data-emoji="❤️">
                                <span class="text-sm">❤️</span>
                            </button>
                            <button class="emoji-react p-1 hover:bg-gray-100 rounded-full" data-message-id="${message.id}" data-emoji="👍">
                                <span class="text-sm">👍</span>
                            </button>
                            <button class="emoji-react p-1 hover:bg-gray-100 rounded-full" data-message-id="${message.id}" data-emoji="😊">
                                <span class="text-sm">😊</span>
                            </button>
                            <button class="more-reactions p-1 hover:bg-gray-100 rounded-full" data-message-id="${message.id}">
                                <i class="fas fa-plus text-xs"></i>
                            </button>
                        </div>
                    </div>
                    
                    <!-- Message Reactions -->
                    ${message.reactions && Object.keys(message.reactions).length > 0 ? 
                        `<div class="message-reactions">
                            ${Object.entries(message.reactions).map(([emoji, users]) => 
                                `<span class="reaction ${users.includes(currentUser.uid) ? 'reacted' : ''}" 
                                       data-message-id="${message.id}" data-emoji="${emoji}">
                                    ${emoji} ${users.length}
                                </span>`
                            ).join('')}
                        </div>` : ''}
                </div>
            </div>
        `;
    }).join('');
    
    // Add event listeners for reactions - FIXED
    container.querySelectorAll('.emoji-react').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const messageId = btn.dataset.messageId;
            const emoji = btn.dataset.emoji;
            toggleMessageReaction(messageId, emoji);
        });
    });
    
    container.querySelectorAll('.reaction').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const messageId = btn.dataset.messageId;
            const emoji = btn.dataset.emoji;
            toggleMessageReaction(messageId, emoji);
        });
    });
    
    // Scroll to bottom
    container.scrollTop = container.scrollHeight;
}

// Toggle message reaction - FIXED
async function toggleMessageReaction(messageId, emoji) {
    if (!currentChatId || !messageId) return;
    
    try {
        const messageRef = doc(db, 'chats', currentChatId, 'messages', messageId);
        const messageDoc = await getDoc(messageRef);
        
        if (messageDoc.exists()) {
            const messageData = messageDoc.data();
            const reactions = messageData.reactions || {};
            
            if (!reactions[emoji]) {
                reactions[emoji] = [];
            }
            
            const userIndex = reactions[emoji].indexOf(currentUser.uid);
            if (userIndex > -1) {
                // Remove reaction
                reactions[emoji].splice(userIndex, 1);
                if (reactions[emoji].length === 0) {
                    delete reactions[emoji];
                }
            } else {
                // Add reaction
                reactions[emoji].push(currentUser.uid);
            }
            
            await updateDoc(messageRef, { reactions });
            
            // Emit reaction via socket
            if (socket && socket.connected) {
                const recipientIds = currentChat.isGroup 
                    ? currentChat.participants.filter(id => id !== currentUser.uid)
                    : [currentChat.uid];
                    
                recipientIds.forEach(recipientId => {
                    socket.emit('message_reaction', {
                        chatId: currentChatId,
                        messageId: messageId,
                        reaction: emoji,
                        recipientId: recipientId
                    });
                });
            }
        }
    } catch (error) {
        console.error('Error toggling reaction:', error);
    }
}

// Send a message
async function sendMessage() {
    const messageInput = document.getElementById('messageText');
    const messageText = messageInput.value.trim();
    
    if (!messageText || !currentChatId) return;
    
    try {
        // Add message to Firestore
        const messageData = {
            text: messageText,
            senderId: currentUser.uid,
            senderName: currentUser.displayName,
            timestamp: serverTimestamp(),
            type: 'text',
            status: 'sent'
        };
        
        const messageRef = await addDoc(collection(db, 'chats', currentChatId, 'messages'), messageData);
        
        // Update chat's last message
        await updateDoc(doc(db, 'chats', currentChatId), {
            lastMessage: messageText,
            lastMessageTime: serverTimestamp()
        });
        
        // Emit via socket for real-time delivery
        if (socket && socket.connected) {
            const recipientIds = currentChat.isGroup 
                ? currentChat.participants.filter(id => id !== currentUser.uid)
                : [currentChat.uid];
                
            recipientIds.forEach(recipientId => {
                socket.emit('send_message', {
                    chatId: currentChatId,
                    message: {
                        ...messageData,
                        id: messageRef.id,
                        timestamp: new Date()
                    },
                    recipientId: recipientId,
                    isGroup: currentChat.isGroup
                });
            });
        }
        
        // Clear input
        messageInput.value = '';
        
        // Stop typing
        if (isTyping) {
            stopTyping();
        }
        
    } catch (error) {
        console.error('Error sending message:', error);
        showToast('Failed to send message', 'error');
    }
}

// Handle incoming socket messages
function handleIncomingMessage(messageData) {
    if (messageData.chatId === currentChatId) {
        console.log('Message received for current chat');
        // Mark as delivered
        if (socket && socket.connected) {
            socket.emit('message_delivered', {
                messageId: messageData.message.id,
                chatId: messageData.chatId,
                senderId: messageData.message.senderId
            });
        }
        
        // Auto-mark as seen if chat is open
        setTimeout(() => {
            markMessagesAsSeen(messageData.chatId);
        }, 1000);
    } else {
        console.log('Message received for another chat');
    }
}

// Search functionality with history - FIXED
async function handleSearch(event) {
    const searchTerm = event.target.value.trim().toLowerCase();
    const isMobile = event.target.id === 'mobileSearchInput';
    const searchResults = document.getElementById(isMobile ? 'mobileSearchResults' : 'searchResults');
    
    if (!searchTerm) {
        if (searchResults) {
            searchResults.classList.add('hidden');
            showSearchHistory(searchResults);
        }
        return;
    }
    
    const filteredUsers = allUsers.filter(user => 
        user.displayName.toLowerCase().includes(searchTerm) ||
        user.email.toLowerCase().includes(searchTerm)
    );
    
    if (searchResults) {
        if (filteredUsers.length === 0) {
            searchResults.innerHTML = '<div class="p-4 text-gray-500 text-center">No users found</div>';
        } else {
            searchResults.innerHTML = filteredUsers.map(user => `
                <div class="search-result-item p-3 hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-b-0" data-user-id="${user.uid}">
                    <div class="flex items-center space-x-3">
                        <div class="relative">
                            <img src="${user.photoURL}" alt="${user.displayName}" class="w-8 h-8 rounded-full">
                            <div class="user-status-indicator status-${user.status}"></div>
                        </div>
                        <div class="flex-1">
                            <p class="font-medium text-gray-900">${user.displayName}</p>
                            <p class="text-sm text-gray-600">${user.email}</p>
                            ${user.bio ? `<p class="text-xs text-gray-500">${user.bio}</p>` : ''}
                        </div>
                        <div class="flex items-center space-x-2">
                            <span class="text-xs text-gray-500 capitalize">${user.status}</span>
                        </div>
                    </div>
                </div>
            `).join('');
            
            // Add click listeners
            searchResults.querySelectorAll('.search-result-item').forEach(item => {
                item.addEventListener('click', () => {
                    const userId = item.dataset.userId;
                    const user = allUsers.find(u => u.uid === userId);
                    if (user) {
                        saveSearchToHistory(user.displayName);
                        startChatWithUser(userId);
                        searchResults.classList.add('hidden');
                        event.target.value = '';
                    }
                });
            });
        }
        searchResults.classList.remove('hidden');
    }
}

// Search history management - FIXED
function saveSearchToHistory(searchTerm) {
    if (!searchHistory.includes(searchTerm)) {
        searchHistory.unshift(searchTerm);
        if (searchHistory.length > 10) {
            searchHistory = searchHistory.slice(0, 10);
        }
        localStorage.setItem('chatSearchHistory', JSON.stringify(searchHistory));
    }
}

function loadSearchHistory() {
    try {
        searchHistory = JSON.parse(localStorage.getItem('chatSearchHistory') || '[]');
    } catch (error) {
        searchHistory = [];
    }
}

function showSearchHistory(resultsContainer) {
    if (searchHistory.length === 0) return;
    
    resultsContainer.innerHTML = `
        <div class="search-history p-2">
            <div class="flex items-center justify-between mb-2">
                <span class="text-sm font-medium text-gray-600">Recent Searches</span>
                <button class="clear-history text-xs text-red-600 hover:text-red-700">Clear</button>
            </div>
            ${searchHistory.map(term => `
                <div class="history-item p-2 hover:bg-gray-100 rounded cursor-pointer text-sm">
                    <i class="fas fa-history text-gray-400 mr-2"></i>${term}
                </div>
            `).join('')}
        </div>
    `;
    
    resultsContainer.classList.remove('hidden');
    
    // Add event listeners
    resultsContainer.querySelector('.clear-history')?.addEventListener('click', () => {
        searchHistory = [];
        localStorage.removeItem('chatSearchHistory');
        resultsContainer.classList.add('hidden');
    });
    
    resultsContainer.querySelectorAll('.history-item').forEach(item => {
        item.addEventListener('click', () => {
            const searchTerm = item.textContent.replace('🕒', '').trim();
            const searchInput = document.getElementById('searchInput');
            const mobileSearchInput = document.getElementById('mobileSearchInput');
            if (searchInput) searchInput.value = searchTerm;
            if (mobileSearchInput) mobileSearchInput.value = searchTerm;
            handleSearch({ target: { value: searchTerm } });
        });
    });
}

// Start chat with a user
async function startChatWithUser(userId) {
    try {
        const otherUser = allUsers.find(user => user.uid === userId);
        if (!otherUser) return;
        
        // Check if chat already exists
        const existingChatsQuery = query(
            collection(db, 'chats'),
            where('participants', 'array-contains', currentUser.uid)
        );
        
        const existingChats = await getDocs(existingChatsQuery);
        let existingChatId = null;
        
        existingChats.forEach(doc => {
            const chatData = doc.data();
            if (!chatData.isGroup && chatData.participants.includes(userId)) {
                existingChatId = doc.id;
            }
        });
        
        if (existingChatId) {
            openChat(existingChatId, userId, false);
        } else {
            // Create new chat
            const newChatRef = await addDoc(collection(db, 'chats'), {
                participants: [currentUser.uid, userId],
                isGroup: false,
                createdAt: serverTimestamp(),
                lastMessage: '',
                lastMessageTime: serverTimestamp()
            });
            
            openChat(newChatRef.id, userId, false);
        }
    } catch (error) {
        console.error('Error starting chat:', error);
        showToast('Failed to start chat', 'error');
    }
}