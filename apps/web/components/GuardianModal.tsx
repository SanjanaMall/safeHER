"use client";

import { useState, useEffect } from "react";
import {
  TrustedContact,
  MAX_CONTACTS,
  getTrustedContacts,
  fetchTrustedContacts,
  addTrustedContact,
  removeTrustedContact,
  setPrimaryContact,
  subscribeToContacts,
} from "../lib/contactsService";

interface GuardianModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
}

export default function GuardianModal({
  isOpen,
  onClose,
  userId,
}: GuardianModalProps) {
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [relationship, setRelationship] = useState("Friend");
  const [isPrimary, setIsPrimary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setContacts(getTrustedContacts(userId));
    if (isOpen) {
      fetchTrustedContacts(userId).then((loaded) => setContacts(loaded));
    }
    const unsub = subscribeToContacts((updated) => setContacts(updated), userId);
    return () => unsub();
  }, [isOpen, userId]);

  if (!isOpen) return null;

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!name.trim()) {
      setError("Please enter the contact's name.");
      return;
    }
    if (!phone.trim() || phone.replace(/[^0-9]/g, "").length < 10) {
      setError("Please enter a valid 10-digit phone number.");
      return;
    }

    setSaving(true);
    const result = await addTrustedContact(
      {
        name: name.trim(),
        phone: phone.trim(),
        relationship: relationship.trim() || "Guardian",
        isPrimary,
      },
      userId
    );
    setSaving(false);

    if (result.success) {
      setContacts(result.contacts);
      const addedName = name.trim();
      setName("");
      setPhone("");
      setRelationship("Friend");
      setIsPrimary(false);
      setSuccessMsg(`✓ Added ${addedName} to your family network!`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } else {
      setError(result.error || "Failed to add contact.");
    }
  }

  async function handleRemoveContact(id: string, contactName: string) {
    setSaving(true);
    const updated = await removeTrustedContact(id, userId);
    setSaving(false);
    setContacts(updated);
    setSuccessMsg(`Removed ${contactName} from contacts.`);
    setTimeout(() => setSuccessMsg(null), 2500);
  }

  async function handleSetPrimary(id: string) {
    setSaving(true);
    const updated = await setPrimaryContact(id, userId);
    setSaving(false);
    setContacts(updated);
  }

  const isMaxReached = contacts.length >= MAX_CONTACTS;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <div className="modal-icon">👥</div>
            <div>
              <h2>Trusted Contacts &amp; Guardians</h2>
              <p className="modal-sub">
                Saved to MongoDB for your personal family network. Emergency alerts and live GPS are shared with these contacts.
              </p>
            </div>
          </div>

          <div className="modal-header-actions">
            <span
              className={`counter-badge ${
                isMaxReached ? "badge-full" : "badge-available"
              }`}
            >
              {contacts.length} / {MAX_CONTACTS} Contacts
            </span>
            <button
              type="button"
              className="modal-close-btn"
              onClick={onClose}
              title="Close modal"
            >
              ✕
            </button>
          </div>
        </div>

        {error && (
          <div className="modal-feedback error">
            <span>⚠️</span> {error}
          </div>
        )}
        {successMsg && (
          <div className="modal-feedback success">
            <span>✓</span> {successMsg}
          </div>
        )}

        <div className="contacts-list-container">
          <h3 className="section-subtitle">
            Active Guardians ({contacts.length})
          </h3>

          {contacts.length === 0 ? (
            <div className="modal-feedback" style={{ marginTop: 8 }}>
              <span>ℹ️</span> No guardians added yet. Add up to 5 trusted family members below so they can monitor your SOS alerts.
            </div>
          ) : (
            <div className="contacts-grid">
              {contacts.map((contact) => (
                <div
                  key={contact.id}
                  className={`contact-card ${
                    contact.isPrimary ? "primary-card" : ""
                  }`}
                >
                  <div className="contact-card-top">
                    <div className="contact-avatar">
                      {contact.relationship.toLowerCase().includes("father")
                        ? "👨‍👧"
                        : contact.relationship.toLowerCase().includes("mother")
                        ? "👩‍👧"
                        : contact.relationship.toLowerCase().includes("sister")
                        ? "👭"
                        : contact.relationship.toLowerCase().includes("brother")
                        ? "👫"
                        : "🛡️"}
                    </div>

                    <div className="contact-info">
                      <div className="contact-name-row">
                        <strong>{contact.name}</strong>
                        {contact.isPrimary && (
                          <span className="primary-pill">★ PRIMARY</span>
                        )}
                      </div>
                      <span className="contact-rel">
                        {contact.relationship} • {contact.phone}
                      </span>
                    </div>
                  </div>

                  <div className="contact-card-actions">
                    {!contact.isPrimary && (
                      <button
                        type="button"
                        className="contact-action-btn primary-action"
                        disabled={saving}
                        onClick={() => handleSetPrimary(contact.id)}
                      >
                        Make Primary
                      </button>
                    )}

                    <a
                      href={`https://wa.me/${contact.phone.replace(/[^0-9]/g, "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="contact-action-btn whatsapp-action"
                      title="Send WhatsApp message"
                    >
                      💬 WhatsApp
                    </a>

                    <button
                      type="button"
                      className="contact-action-btn delete-action"
                      disabled={saving}
                      onClick={() =>
                        handleRemoveContact(contact.id, contact.name)
                      }
                      title="Remove contact"
                    >
                      🗑️ Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-form-section">
          {isMaxReached ? (
            <div className="max-contacts-banner">
              <span className="max-icon">🔒</span>
              <div>
                <strong>
                  Maximum Limit Reached ({MAX_CONTACTS}/{MAX_CONTACTS})
                </strong>
                <p>
                  You have configured the maximum allowed 5 trusted contacts. To
                  add a new contact, please remove one from your active list
                  above.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleAddContact} className="add-contact-form">
              <h3 className="section-subtitle">
                Add New Contact ({MAX_CONTACTS - contacts.length} slot
                {MAX_CONTACTS - contacts.length > 1 ? "s" : ""} left)
              </h3>

              <div className="add-contact-grid">
                <div>
                  <label className="form-sublabel">Full Name</label>
                  <input
                    className="input sm"
                    placeholder="e.g. Ramesh Kumar"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label className="form-sublabel">Relationship</label>
                  <select
                    className="input sm select"
                    value={relationship}
                    onChange={(e) => setRelationship(e.target.value)}
                  >
                    <option value="Father">Father</option>
                    <option value="Mother">Mother</option>
                    <option value="Sister">Sister</option>
                    <option value="Brother">Brother</option>
                    <option value="Friend">Friend</option>
                    <option value="Partner">Partner / Spouse</option>
                    <option value="Guardian">Guardian</option>
                  </select>
                </div>

                <div>
                  <label className="form-sublabel">Phone Number</label>
                  <input
                    className="input sm"
                    type="tel"
                    placeholder="+91 98765 XXXXX"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="add-contact-footer">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                  />
                  <span>Set as primary emergency guardian</span>
                </label>

                <button
                  type="submit"
                  className="primary-button sm"
                  disabled={saving}
                >
                  {saving ? "Saving..." : "+ Add Contact"}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="modal-footer">
          <span className="modal-hint">
            💡 Guardians can sign in directly with their registered mobile number to monitor your live location &amp; SOS alerts.
          </span>
          <button type="button" className="dark-button sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
