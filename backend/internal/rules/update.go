package rules

import (
	"context"
	"errors"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

// Check only reads the remote head. The installed snapshot changes on explicit Sync.
func (m *Manager) Check(ctx context.Context, id string) (model.RuleSource, error) {
	if !m.operation.TryLock() {
		return model.RuleSource{}, errors.New("规则库正在更新或加载")
	}
	defer m.operation.Unlock()
	m.mu.RLock()
	source, ok := m.sources[id]
	m.mu.RUnlock()
	if !ok {
		return source, errors.New("未知规则源")
	}
	if source.ArchivedOn != "" {
		return source, nil
	}
	err := m.checkHead(ctx, &source)
	if err != nil {
		source.Error = err.Error()
	} else if source.Status != "cache_invalid" {
		source.Error = ""
		if source.Version != "" {
			source.Status = "ready"
		} else {
			source.Status = "not_initialized"
		}
	}
	if e := m.saveMetadata(source); e != nil {
		return source, e
	}
	return source, err
}

// The caller owns operation. Persist just the source and leave its categories intact.
func (m *Manager) saveMetadata(source model.RuleSource) error {
	if err := m.store.SaveSource(source, nil, false); err != nil {
		return m.fail(source, err)
	}
	m.mu.Lock()
	m.sources[source.ID] = source
	m.mu.Unlock()
	return nil
}
