<?php
declare(strict_types=1);

final class Briefing
{
    public function __construct(
        private PDO $db,
        private int $userId,
    ) {}

    /** @param array<string, scalar> $query */
    public function build(array $query): array
    {
        $params = $this->params($query);
        $eventsPage = $this->eventsPage(
            $params['archived_filter'],
            $params['since'],
            $params['page'],
            $params['limit'],
            $params['hide_own'],
        );
        return [
            'pinned' => $this->pinned($params['archived_filter'], $params['server_now']),
            'events' => $eventsPage['events'],
            'page' => $params['page'],
            'limit' => $params['limit'],
            'has_more' => $eventsPage['has_more'],
        ];
    }

    /**
     * @param array<string, scalar> $query
     * @return array{since: string, server_now: string, page: int, limit: int, archived_filter: string, hide_own: bool}
     */
    private function params(array $query): array
    {
        $period = $query['period'] ?? '7d';
        $seconds = match ($period) {
            '24h' => 86400,
            '3d' => 3 * 86400,
            '7d' => 7 * 86400,
            default => throw new ApiError('Недопустимый период', 422),
        };
        $page = isset($query['page']) ? (int) $query['page'] : 1;
        $limit = isset($query['limit']) ? (int) $query['limit'] : 20;
        if ($page < 1 || $limit < 1 || $limit > 50) {
            throw new ApiError('Некорректные параметры page или limit', 422);
        }
        $hideArchived = !isset($query['hide_archived']) || !in_array((string) $query['hide_archived'], ['0', 'false'], true);
        $hideOwn = !isset($query['hide_own']) || !in_array((string) $query['hide_own'], ['0', 'false'], true);
        return [
            'since' => gmdate('Y-m-d\TH:i:s\Z', time() - $seconds),
            'server_now' => gmdate('Y-m-d\TH:i:s\Z'),
            'page' => $page,
            'limit' => $limit,
            'archived_filter' => $hideArchived ? 'AND p.archived = 0' : '',
            'hide_own' => $hideOwn,
        ];
    }

    /** @return list<array<string, mixed>> */
    private function pinned(string $archivedFilter, string $serverNow): array
    {
        $pinnedRows = Database::all($this->db,
            "SELECT t.id AS task_id, t.title AS task_title, t.status, t.due_at, t.updated_at, p.id AS project_id, p.name AS project_name, p.archived AS project_archived
             FROM tasks t JOIN projects p ON p.id = t.project_id
             WHERE p.owner_id = ? $archivedFilter
             AND (t.status = 'blocked' OR (t.due_at IS NOT NULL AND t.due_at < ? AND t.status != 'done'))
             ORDER BY t.updated_at DESC, t.due_at DESC, t.id DESC",
            [$this->userId, $serverNow]
        );
        $pinned = [];
        foreach ($pinnedRows as $row) {
            $row['project_archived'] = (bool) $row['project_archived'];
            if ($row['status'] === 'blocked') {
                $pinned[] = $this->snapshotItem($row, BriefingSnapshotKind::Blocked, 'заблокирована', $row['updated_at']);
            }
            if ($row['due_at'] !== null && $row['due_at'] < $serverNow && $row['status'] !== 'done') {
                $pinned[] = $this->snapshotItem($row, BriefingSnapshotKind::Overdue, 'срок', $row['due_at']);
            }
        }
        usort($pinned, static fn(array $a, array $b): int => strcmp($b['occurred_at'], $a['occurred_at']));
        return $pinned;
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private function snapshotItem(array $row, BriefingSnapshotKind $kind, string $summary, string $occurredAt): array
    {
        return [
            'source' => 'snapshot',
            'kind' => $kind->value,
            'kind_label' => $kind->label(),
            'pinned' => true,
            'project_id' => (int) $row['project_id'],
            'project_name' => $row['project_name'],
            'project_archived' => $row['project_archived'],
            'task_id' => (int) $row['task_id'],
            'task_title' => $row['task_title'],
            'summary' => $summary,
            'occurred_at' => $occurredAt,
        ];
    }

    /**
     * @return array{events: list<array<string, mixed>>, has_more: bool}
     */
    private function eventsPage(string $archivedFilter, string $since, int $page, int $limit, bool $hideOwn): array
    {
        $ownFilter = $hideOwn ? 'AND e.actor_user_id != ?' : '';
        $filterParams = [$this->userId, $since];
        if ($hideOwn) {
            $filterParams[] = $this->userId;
        }
        $eventCount = (int) Database::one($this->db,
            "SELECT COUNT(*) AS c FROM activity_events e
             JOIN projects p ON p.id = e.project_id
             WHERE p.owner_id = ? AND e.created_at >= ? $archivedFilter $ownFilter",
            $filterParams
        )['c'];
        $offset = ($page - 1) * $limit;
        $pageParams = [...$filterParams, $limit, $offset];
        $eventRows = Database::all($this->db,
            "SELECT e.id, e.kind, e.summary, e.created_at AS occurred_at, e.actor_user_id,
                    p.id AS project_id, p.name AS project_name, p.archived AS project_archived,
                    t.id AS task_id, t.title AS task_title, u.name AS actor_name
             FROM activity_events e
             JOIN projects p ON p.id = e.project_id
             JOIN tasks t ON t.id = e.task_id
             JOIN users u ON u.id = e.actor_user_id
             WHERE p.owner_id = ? AND e.created_at >= ? $archivedFilter $ownFilter
             ORDER BY e.created_at DESC, e.id DESC
             LIMIT ? OFFSET ?",
            $pageParams
        );
        $events = array_map(fn(array $row): array => $this->eventItem($row), $eventRows);
        return ['events' => $events, 'has_more' => $offset + count($events) < $eventCount];
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private function eventItem(array $row): array
    {
        $kind = ActivityKind::tryFrom((string) $row['kind']);
        if ($kind === null) {
            throw new RuntimeException('Неизвестный kind события: ' . $row['kind']);
        }
        return [
            'source' => 'event',
            'id' => (int) $row['id'],
            'kind' => $kind->value,
            'kind_label' => $kind->label(),
            'pinned' => false,
            'project_id' => (int) $row['project_id'],
            'project_name' => $row['project_name'],
            'project_archived' => (bool) $row['project_archived'],
            'task_id' => (int) $row['task_id'],
            'task_title' => $row['task_title'],
            'summary' => (string) $row['summary'],
            'occurred_at' => $row['occurred_at'],
            'actor_user_id' => (int) $row['actor_user_id'],
            'actor_name' => $row['actor_name'],
        ];
    }

}